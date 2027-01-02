/**
 * Client-side AES-256-GCM helpers (FILE-6, MEM-12). WebCrypto only, with an injectable provider so
 * React Native can pass a polyfill (e.g. react-native-quick-crypto) where `globalThis.crypto.subtle`
 * is missing. The relay only ever sees the output of these functions.
 *
 * Wire format (chunked so a tampered, truncated or reordered blob is always detected):
 *   "TRY1" | chunkSize u32 BE | noncePrefix 8 bytes | chunk_0 | ... | chunk_n
 * Each chunk is AES-GCM(plaintext chunk) with a 16-byte tag appended. Nonce = prefix | counter u32 BE.
 * AAD = header (16 bytes) | counter u32 BE | finalFlag byte, which authenticates order and the end of stream.
 */
import { base64UrlDecode, base64UrlEncode } from './token.js';

export interface CryptoProvider {
  getRandomValues<T extends ArrayBufferView | null>(array: T): T;
  subtle: SubtleCrypto;
}

export const KEY_BYTES = 32;
export const DEFAULT_CHUNK_BYTES = 1024 * 1024;
const MAGIC = [0x54, 0x52, 0x59, 0x31]; // "TRY1"
const HEADER_BYTES = 16;
const TAG_BYTES = 16;

export class CryptoFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CryptoFormatError';
  }
}

export function defaultCryptoProvider(): CryptoProvider {
  const c = (globalThis as { crypto?: CryptoProvider }).crypto;
  if (!c?.subtle) {
    throw new Error('WebCrypto is unavailable: pass a CryptoProvider (e.g. react-native-quick-crypto) explicitly');
  }
  return c;
}

export interface CryptoOptions {
  provider?: CryptoProvider;
}

export interface EncryptOptions extends CryptoOptions {
  chunkSize?: number;
}

/** 32 random bytes. Generate once on the Core PC and show it as the recovery key; never upload it. */
export function generateKey(opts: CryptoOptions = {}): Uint8Array {
  return (opts.provider ?? defaultCryptoProvider()).getRandomValues(new Uint8Array(KEY_BYTES));
}

export const keyToBase64Url = (key: Uint8Array): string => base64UrlEncode(key);

export function keyFromBase64Url(text: string): Uint8Array {
  const key = base64UrlDecode(text.trim());
  if (!key || key.length !== KEY_BYTES) throw new CryptoFormatError('invalid key: expected 32 bytes, base64url');
  return key;
}

async function importKey(provider: CryptoProvider, key: Uint8Array): Promise<CryptoKey> {
  if (key.length !== KEY_BYTES) throw new CryptoFormatError('key must be 32 bytes (AES-256)');
  return provider.subtle.importKey('raw', key as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function chunkParams(header: Uint8Array, counter: number, final: boolean) {
  const nonce = new Uint8Array(12);
  nonce.set(header.subarray(8, 16), 0);
  new DataView(nonce.buffer).setUint32(8, counter, false);
  const aad = new Uint8Array(HEADER_BYTES + 5);
  aad.set(header, 0);
  new DataView(aad.buffer).setUint32(HEADER_BYTES, counter, false);
  aad[HEADER_BYTES + 4] = final ? 1 : 0;
  return { name: 'AES-GCM' as const, iv: nonce as BufferSource, additionalData: aad as BufferSource, tagLength: TAG_BYTES * 8 };
}

/** Length of `encryptBytes` output for a file of `plainBytes`: rows filed from a memo record this, local copies are plain. */
export function sealedSize(plainBytes: number, chunkSize: number = DEFAULT_CHUNK_BYTES): number {
  return HEADER_BYTES + plainBytes + Math.max(1, Math.ceil(plainBytes / chunkSize)) * TAG_BYTES;
}

export async function encryptBytes(key: Uint8Array, plaintext: Uint8Array, opts: EncryptOptions = {}): Promise<Uint8Array> {
  const provider = opts.provider ?? defaultCryptoProvider();
  const chunkSize = opts.chunkSize ?? DEFAULT_CHUNK_BYTES;
  if (!Number.isInteger(chunkSize) || chunkSize <= 0 || chunkSize > 0xffffffff) throw new RangeError('invalid chunkSize');
  const cryptoKey = await importKey(provider, key);

  const header = new Uint8Array(HEADER_BYTES);
  header.set(MAGIC, 0);
  new DataView(header.buffer).setUint32(4, chunkSize, false);
  provider.getRandomValues(header.subarray(8, 16));

  const chunks = Math.max(1, Math.ceil(plaintext.length / chunkSize));
  const out = new Uint8Array(sealedSize(plaintext.length, chunkSize));
  out.set(header, 0);
  let offset = HEADER_BYTES;
  for (let i = 0; i < chunks; i++) {
    const slice = plaintext.subarray(i * chunkSize, Math.min(plaintext.length, (i + 1) * chunkSize));
    const sealed = new Uint8Array(await provider.subtle.encrypt(chunkParams(header, i, i === chunks - 1), cryptoKey, slice as BufferSource));
    out.set(sealed, offset);
    offset += sealed.length;
  }
  return out;
}

export async function decryptBytes(key: Uint8Array, data: Uint8Array, opts: CryptoOptions = {}): Promise<Uint8Array> {
  const provider = opts.provider ?? defaultCryptoProvider();
  const cryptoKey = await importKey(provider, key);
  if (data.length < HEADER_BYTES + TAG_BYTES || MAGIC.some((b, i) => data[i] !== b)) {
    throw new CryptoFormatError('not a Tarry encrypted blob');
  }
  const header = data.subarray(0, HEADER_BYTES);
  const chunkSize = new DataView(data.buffer, data.byteOffset).getUint32(4, false);
  if (chunkSize === 0) throw new CryptoFormatError('corrupt header');
  const body = data.subarray(HEADER_BYTES);
  const wire = chunkSize + TAG_BYTES;
  const chunks = Math.ceil(body.length / wire);
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let i = 0; i < chunks; i++) {
    const sealed = body.subarray(i * wire, Math.min(body.length, (i + 1) * wire));
    let plain: Uint8Array;
    try {
      plain = new Uint8Array(await provider.subtle.decrypt(chunkParams(header, i, i === chunks - 1), cryptoKey, sealed as BufferSource));
    } catch {
      throw new CryptoFormatError('decryption failed: wrong key or corrupted/truncated data');
    }
    parts.push(plain);
    total += plain.length;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

/** Encrypts a small JSON value with the account file key; returns base64url. Only the key holder can open it. */
export async function sealJson(key: Uint8Array, value: unknown, opts: EncryptOptions = {}): Promise<string> {
  const json = JSON.stringify(value);
  if (json === undefined) throw new TypeError('value is not JSON-serializable');
  return base64UrlEncode(await encryptBytes(key, new TextEncoder().encode(json), opts));
}

/** Reverse of sealJson. Any decode, decrypt or parse failure surfaces as CryptoFormatError. */
export async function openSealedJson(key: Uint8Array, sealed: string, opts: CryptoOptions = {}): Promise<unknown> {
  const data = base64UrlDecode(sealed);
  if (!data) throw new CryptoFormatError('sealed value is not valid base64url');
  const plain = await decryptBytes(key, data, opts);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
  } catch {
    throw new CryptoFormatError('sealed value does not contain valid JSON');
  }
}

// WebCrypto helpers: base64url, AES-256-GCM token encryption, HMAC-SHA256, PKCE.

const enc = new TextEncoder();
const dec = new TextDecoder();

export function toB64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromB64Url(s: string): Uint8Array {
  const b64 = s.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Accepts standard or url-safe base64. */
export function fromB64Any(s: string): Uint8Array {
  return fromB64Url(s.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''));
}

export function randomToken(bytes = 32): string {
  return toB64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256(data: string | Uint8Array): Promise<Uint8Array> {
  const buf = typeof data === 'string' ? enc.encode(data) : data;
  return new Uint8Array(await crypto.subtle.digest("SHA-256", buf as BufferSource));
}

/** RFC 7636 S256 challenge. */
export async function pkceChallenge(verifier: string): Promise<string> {
  return toB64Url(await sha256(verifier));
}

export async function hmacSha256(secret: string | Uint8Array, data: string): Promise<Uint8Array> {
  const keyData = typeof secret === 'string' ? enc.encode(secret) : secret;
  const key = await crypto.subtle.importKey('raw', keyData as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

/** Constant-time comparison. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  return timingSafeEqual(enc.encode(a), enc.encode(b));
}

// --- AES-256-GCM token encryption ------------------------------------------------------------
// Stored format: "v1.<iv b64url>.<ciphertext+tag b64url>". The key (TOKEN_ENCRYPTION_KEY) is 32 random bytes, base64.

export const TOKEN_FORMAT_VERSION = 'v1';

async function importAesKey(keyB64: string): Promise<CryptoKey> {
  const raw = fromB64Any(keyB64);
  if (raw.length !== 32) {
    throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes (base64). Generate: openssl rand -base64 32');
  }
  return await crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptToken(plaintext: string, keyB64: string, aad?: string): Promise<string> {
  const key = await importAesKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const params: AesGcmParams = { name: 'AES-GCM', iv, ...(aad ? { additionalData: enc.encode(aad) } : {}) };
  const ct = new Uint8Array(await crypto.subtle.encrypt(params, key, enc.encode(plaintext)));
  return `${TOKEN_FORMAT_VERSION}.${toB64Url(iv)}.${toB64Url(ct)}`;
}

export async function decryptToken(stored: string, keyB64: string, aad?: string): Promise<string> {
  const [version, ivPart, ctPart, extra] = stored.split('.');
  if (version !== TOKEN_FORMAT_VERSION || !ivPart || !ctPart || extra !== undefined) {
    throw new Error('unsupported token format');
  }
  const key = await importAesKey(keyB64);
  const params: AesGcmParams = { name: 'AES-GCM', iv: fromB64Url(ivPart) as BufferSource, ...(aad ? { additionalData: enc.encode(aad) } : {}) };
  const pt = await crypto.subtle.decrypt(params, key, fromB64Url(ctPart) as BufferSource);
  return dec.decode(pt);
}

/** Decode a JWT payload without verifying it (call only after the auth server accepted the token). */
export function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const part = jwt.split('.')[1];
  if (!part) return {};
  try {
    return JSON.parse(dec.decode(fromB64Url(part)));
  } catch {
    return {};
  }
}

import 'react-native-get-random-values';
import { gcm } from '@noble/ciphers/aes.js';
import type { CryptoProvider } from '@tarry/relay/crypto';

interface GcmParams {
  name: string;
  iv: BufferSource;
  additionalData?: BufferSource;
  tagLength?: number;
}

const view = (b: BufferSource): Uint8Array =>
  b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);

const toArrayBuffer = (u: Uint8Array): ArrayBuffer =>
  u.byteOffset === 0 && u.byteLength === u.buffer.byteLength ? (u.buffer as ArrayBuffer) : (u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer);

/**
 * AES-256-GCM on one chunk. `encrypt` returns the ciphertext with the 16-byte tag appended and `decrypt` takes
 * the same, which is what WebCrypto (the PC app) produces and expects.
 */
export interface AesGcmEngine {
  importKey(raw: Uint8Array): Promise<unknown>;
  encrypt(key: unknown, iv: Uint8Array, aad: Uint8Array | undefined, data: Uint8Array): Promise<Uint8Array>;
  decrypt(key: unknown, iv: Uint8Array, aad: Uint8Array | undefined, data: Uint8Array): Promise<Uint8Array>;
}

/**
 * Pure JS (`@noble/ciphers`). Correct everywhere, but it runs on the JS thread and Hermes has no JIT: a large
 * file holds the whole app still while it is encrypted or decrypted. Only the fallback.
 */
export const nobleAesGcm: AesGcmEngine = {
  importKey: async (raw) => new Uint8Array(raw),
  encrypt: async (key, iv, aad, data) => gcm(key as Uint8Array, iv, aad).encrypt(data),
  decrypt: async (key, iv, aad, data) => gcm(key as Uint8Array, iv, aad).decrypt(data),
};

const TAG_BYTES = 16;

/**
 * The platform's AES-GCM through `expo-crypto`: the work happens on a native background thread, so the app stays
 * usable while a file is received or sent. Null when this binary does not have the native module.
 */
export function nativeAesGcm(): AesGcmEngine | null {
  let aes: typeof import('expo-crypto');
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    aes = require('expo-crypto') as typeof import('expo-crypto');
    if (typeof aes.aesDecryptAsync !== 'function' || typeof aes.AESEncryptionKey?.import !== 'function') return null;
  } catch {
    return null;
  }
  type Key = InstanceType<typeof aes.AESEncryptionKey>;
  return {
    importKey: (raw) => aes.AESEncryptionKey.import(raw),
    async encrypt(key, iv, aad, data) {
      const sealed = await aes.aesEncryptAsync(data, key as Key, { nonce: { bytes: iv }, ...(aad ? { additionalData: aad } : {}) });
      return sealed.ciphertext({ includeTag: true });
    },
    async decrypt(key, iv, aad, data) {
      const sealed = aes.AESSealedData.fromParts(iv, data, TAG_BYTES);
      return aes.aesDecryptAsync(sealed, key as Key, aad ? { additionalData: aad } : {});
    },
  };
}

interface ImportedKey {
  __key: unknown;
}

/**
 * React Native has no WebCrypto `subtle`. This implements the slice of it that `@tarry/relay/crypto` uses
 * (`importKey('raw')`, AES-GCM `encrypt` / `decrypt`): natively when the app has `expo-crypto`, otherwise with the
 * audited pure JS `@noble/ciphers`.
 */
export function createReactNativeCryptoProvider(engine: AesGcmEngine = nativeAesGcm() ?? nobleAesGcm): CryptoProvider {
  const subtle = {
    async importKey(format: string, keyData: BufferSource): Promise<CryptoKey> {
      if (format !== 'raw') throw new Error('only raw keys are supported');
      return { __key: await engine.importKey(new Uint8Array(view(keyData))) } as unknown as CryptoKey;
    },
    async encrypt(params: GcmParams, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer> {
      const aad = params.additionalData ? view(params.additionalData) : undefined;
      return toArrayBuffer(await engine.encrypt((key as unknown as ImportedKey).__key, view(params.iv), aad, view(data)));
    },
    async decrypt(params: GcmParams, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer> {
      const aad = params.additionalData ? view(params.additionalData) : undefined;
      return toArrayBuffer(await engine.decrypt((key as unknown as ImportedKey).__key, view(params.iv), aad, view(data)));
    },
  };
  return {
    getRandomValues: (array) => globalThis.crypto.getRandomValues(array as never) as never,
    subtle: subtle as unknown as SubtleCrypto,
  };
}

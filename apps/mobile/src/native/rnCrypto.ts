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

const toArrayBuffer = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

interface RawKey {
  __raw: Uint8Array;
}

/**
 * React Native has no WebCrypto `subtle`. This implements the slice of it that `@tarry/relay/crypto` uses
 * (`importKey('raw')`, AES-GCM `encrypt` / `decrypt`) with the audited pure JS `@noble/ciphers`.
 */
export function createReactNativeCryptoProvider(): CryptoProvider {
  const subtle = {
    async importKey(format: string, keyData: BufferSource): Promise<CryptoKey> {
      if (format !== 'raw') throw new Error('only raw keys are supported');
      return { __raw: new Uint8Array(view(keyData)) } as unknown as CryptoKey;
    },
    async encrypt(params: GcmParams, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer> {
      const k = (key as unknown as RawKey).__raw;
      const aad = params.additionalData ? view(params.additionalData) : undefined;
      return toArrayBuffer(gcm(k, view(params.iv), aad).encrypt(view(data)));
    },
    async decrypt(params: GcmParams, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer> {
      const k = (key as unknown as RawKey).__raw;
      const aad = params.additionalData ? view(params.additionalData) : undefined;
      return toArrayBuffer(gcm(k, view(params.iv), aad).decrypt(view(data)));
    },
  };
  return {
    getRandomValues: (array) => globalThis.crypto.getRandomValues(array as never) as never,
    subtle: subtle as unknown as SubtleCrypto,
  };
}

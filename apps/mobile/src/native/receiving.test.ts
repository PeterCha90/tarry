import { decryptBytes, encryptBytes } from '@tarry/relay/crypto';
import { receivedFraction, receiving } from './receiving';
import { createReactNativeCryptoProvider, nativeAesGcm, nobleAesGcm } from './rnCrypto';

// expo-crypto's AES API, backed by the pure JS cipher: what the native module does, minus the native thread
jest.mock('expo-crypto', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { gcm } = require('@noble/ciphers/aes.js') as typeof import('@noble/ciphers/aes.js');
  class AESEncryptionKey {
    raw: Uint8Array;
    constructor(bytes: Uint8Array) {
      this.raw = bytes;
    }
    static import = jest.fn(async (bytes: Uint8Array) => new AESEncryptionKey(bytes));
  }
  class AESSealedData {
    nonce: Uint8Array;
    sealed: Uint8Array;
    constructor(iv: Uint8Array, ciphertextWithTag: Uint8Array) {
      this.nonce = iv;
      this.sealed = ciphertextWithTag;
    }
    static fromParts(iv: Uint8Array, ciphertextWithTag: Uint8Array, tagLength: number) {
      if (tagLength !== 16) throw new Error('unexpected tag length');
      return new AESSealedData(iv, ciphertextWithTag);
    }
    async ciphertext(options: { includeTag?: boolean }) {
      return options.includeTag ? this.sealed : this.sealed.subarray(0, this.sealed.length - 16);
    }
  }
  return {
    AESEncryptionKey,
    AESSealedData,
    aesEncryptAsync: jest.fn(async (data: Uint8Array, key: AESEncryptionKey, o: { nonce: { bytes: Uint8Array }; additionalData?: Uint8Array }) => {
      return new AESSealedData(o.nonce.bytes, gcm(key.raw, o.nonce.bytes, o.additionalData).encrypt(data));
    }),
    aesDecryptAsync: jest.fn(async (sealed: AESSealedData, key: AESEncryptionKey, o: { additionalData?: Uint8Array }) => {
      return gcm(key.raw, sealed.nonce, o.additionalData).decrypt(sealed.sealed);
    }),
  };
});

describe('native AES-GCM engine (expo-crypto)', () => {
  const key = new Uint8Array(32).fill(9);
  const plain = new Uint8Array(2500).map((_, i) => (i * 7) % 251);

  it('is used when the app has the native module, and reads what the pure JS engine wrote', async () => {
    const engine = nativeAesGcm();
    expect(engine).not.toBeNull();
    const native = createReactNativeCryptoProvider(engine!);
    const js = createReactNativeCryptoProvider(nobleAesGcm);
    const fromJs = await encryptBytes(key, plain, { provider: js, chunkSize: 1000 });
    expect(await decryptBytes(key, fromJs, { provider: native })).toEqual(plain);
    const fromNative = await encryptBytes(key, plain, { provider: native, chunkSize: 1000 });
    expect(fromNative.length).toBe(16 + 2500 + 3 * 16);
    expect(await decryptBytes(key, fromNative, { provider: js })).toEqual(plain);
    const aes = jest.requireMock('expo-crypto') as { aesDecryptAsync: jest.Mock; aesEncryptAsync: jest.Mock };
    expect(aes.aesDecryptAsync).toHaveBeenCalledTimes(3);
    expect(aes.aesEncryptAsync).toHaveBeenCalledTimes(3);
  });

  it('rejects a tampered file', async () => {
    const native = createReactNativeCryptoProvider(nativeAesGcm()!);
    const sealed = await encryptBytes(key, plain, { provider: native, chunkSize: 1000 });
    sealed[40] = (sealed[40] ?? 0) ^ 1;
    await expect(decryptBytes(key, sealed, { provider: native })).rejects.toThrow();
  });
});

describe('files being received', () => {
  it('lists a file from start to end and tells its listeners', () => {
    const seen: number[] = [];
    const off = receiving.subscribe(() => seen.push(receiving.getSnapshot().length));
    receiving.start('a', 'photo.jpg', 1000);
    expect(receiving.getSnapshot()).toEqual([{ id: 'a', name: 'photo.jpg', loaded: 0, total: 1000 }]);
    receiving.progress('a', 1000, 1000);
    expect(receiving.getSnapshot()[0]?.loaded).toBe(1000);
    receiving.end('a');
    receiving.end('a');
    off();
    expect(receiving.getSnapshot()).toEqual([]);
    expect(seen).toEqual([1, 1, 0]);
  });

  it('ignores progress for a file that is not being received', () => {
    receiving.progress('ghost', 5, 10);
    expect(receiving.getSnapshot()).toEqual([]);
  });

  it('adds every file up for the bar, and has no number until a size is known', () => {
    expect(receivedFraction([{ id: 'a', name: 'a', loaded: 0, total: 0 }])).toBeNull();
    expect(
      receivedFraction([
        { id: 'a', name: 'a', loaded: 300, total: 300 },
        { id: 'b', name: 'b', loaded: 100, total: 700 },
      ]),
    ).toBe(0.4);
  });
});

describe('the notice when a receive ends', () => {
  it('replaces the notice and clears only the one on screen', () => {
    const seen: (string | null)[] = [];
    const off = receiving.subscribe(() => seen.push(receiving.getNotice()?.kind ?? null));
    receiving.notify({ kind: 'done', name: 'a.pdf', uri: 'file:///a.pdf' });
    const first = receiving.getNotice()!;
    receiving.notify({ kind: 'failed', undecryptable: false });
    const second = receiving.getNotice()!;
    expect(second.id).toBeGreaterThan(first.id);
    receiving.clearNotice(first.id);
    expect(receiving.getNotice()).toBe(second);
    receiving.clearNotice(second.id);
    off();
    expect(receiving.getNotice()).toBeNull();
    expect(seen).toEqual(['done', 'failed', null]);
  });
});

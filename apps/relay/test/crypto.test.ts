import { describe, expect, it } from 'vitest';
import { CryptoFormatError, DEFAULT_CHUNK_BYTES, encryptBytes, generateKey, openSealedJson, sealJson, sealedSize } from '../src/crypto.js';

describe('sealJson / openSealedJson', () => {
  it('seals JSON so only the same key opens it', async () => {
    const key = generateKey();
    const sealed = await sealJson(key, { name: '김 "태리"\n', phone: '01012345678' });
    expect(sealed).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(sealed).not.toContain('0101');
    expect(await openSealedJson(key, sealed)).toEqual({ name: '김 "태리"\n', phone: '01012345678' });
    await expect(openSealedJson(generateKey(), sealed)).rejects.toBeInstanceOf(CryptoFormatError);
    await expect(openSealedJson(key, sealed.slice(0, -4) + 'AAAA')).rejects.toBeInstanceOf(CryptoFormatError);
    await expect(openSealedJson(key, '%%%')).rejects.toBeInstanceOf(CryptoFormatError);
  });
});

describe('sealedSize', () => {
  it('is the length encryptBytes produces, across chunk boundaries', async () => {
    const key = generateKey();
    for (const n of [0, 1, 7, 8, 9, 16, 25]) {
      expect(sealedSize(n, 8)).toBe((await encryptBytes(key, new Uint8Array(n), { chunkSize: 8 })).length);
    }
    for (const n of [5000, DEFAULT_CHUNK_BYTES + 1]) {
      expect(sealedSize(n)).toBe((await encryptBytes(key, new Uint8Array(n))).length);
    }
  });
});

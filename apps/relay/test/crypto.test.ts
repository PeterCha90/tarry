import { describe, expect, it } from 'vitest';
import { CryptoFormatError, generateKey, openSealedJson, sealJson } from '../src/crypto.js';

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

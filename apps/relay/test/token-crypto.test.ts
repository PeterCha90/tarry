import { describe, expect, it } from 'vitest';
import {
  CryptoFormatError,
  decryptBytes,
  encryptBytes,
  generateKey,
  keyFromBase64Url,
  keyToBase64Url,
  type CryptoProvider,
} from '../src/crypto.js';
import { base64UrlDecode, base64UrlEncode, signRelayToken, timingSafeEqualStrings, verifyRelayToken } from '../src/token.js';
import { bytes, uuid } from './helpers.js';

describe('relay token', () => {
  const secret = 'unit-test-secret-unit-test-secret-1';
  const claims = { user_id: uuid(), device_id: uuid(), exp: 2_000_000_000 };

  it('round-trips claims', async () => {
    const token = await signRelayToken(claims, secret);
    expect(await verifyRelayToken(token, secret, 1_900_000_000)).toEqual({ ok: true, claims });
  });

  it('rejects expiry boundary, wrong secret and tampering', async () => {
    const token = await signRelayToken(claims, secret);
    expect(await verifyRelayToken(token, secret, claims.exp)).toEqual({ ok: false, reason: 'expired' });
    expect(await verifyRelayToken(token, secret, claims.exp + 1)).toEqual({ ok: false, reason: 'expired' });
    expect(await verifyRelayToken(token, 'other-secret-other-secret-other-1', 1)).toEqual({ ok: false, reason: 'bad_signature' });
    const [p, s] = token.split('.') as [string, string];
    const forged = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ ...claims, exp: 3_000_000_000 })));
    expect((await verifyRelayToken(`${forged}.${s}`, secret, 1)).ok).toBe(false);
    expect(await verifyRelayToken(`${p}`, secret, 1)).toEqual({ ok: false, reason: 'malformed' });
    expect(await verifyRelayToken(`${p}.!!!`, secret, 1)).toEqual({ ok: false, reason: 'malformed' });
    expect((await verifyRelayToken('a.b.c', secret, 1)).ok).toBe(false);
  });

  it('rejects structurally valid signatures over bad claims', async () => {
    const missing = await signRelayToken({ user_id: claims.user_id } as never, secret);
    expect(await verifyRelayToken(missing, secret, 1)).toEqual({ ok: false, reason: 'bad_claims' });
    const strExp = await signRelayToken({ ...claims, exp: '2000000000' as never }, secret);
    expect(await verifyRelayToken(strExp, secret, 1)).toEqual({ ok: false, reason: 'bad_claims' });
  });

  it('base64url helpers and constant-time compare behave', async () => {
    const data = bytes(300);
    expect(base64UrlDecode(base64UrlEncode(data))).toEqual(data);
    expect(base64UrlDecode('a+b')).toBeNull();
    expect(await timingSafeEqualStrings('abc', 'abc')).toBe(true);
    expect(await timingSafeEqualStrings('abc', 'abd')).toBe(false);
    expect(await timingSafeEqualStrings('abc', 'abcd')).toBe(false);
  });
});

describe('AES-GCM helpers', () => {
  const key = generateKey();

  it('round-trips empty, small, exact-chunk and multi-chunk data', async () => {
    for (const [n, chunk] of [[0, 16], [1, 16], [16, 16], [17, 16], [100, 16], [5000, 1024], [70000, undefined]] as const) {
      const plain = bytes(n);
      const sealed = await encryptBytes(key, plain, chunk ? { chunkSize: chunk } : {});
      expect(sealed.length).toBeGreaterThan(n);
      expect(await decryptBytes(key, sealed)).toEqual(plain);
    }
  });

  it('does not leak plaintext and uses fresh nonces', async () => {
    const plain = new TextEncoder().encode('top secret top secret top secret');
    const a = await encryptBytes(key, plain);
    const b = await encryptBytes(key, plain);
    expect(a).not.toEqual(b);
    expect(new TextDecoder().decode(a)).not.toContain('top secret');
  });

  it('fails on wrong key, bit flips, truncation, chunk reordering and foreign data', async () => {
    const plain = bytes(100);
    const sealed = await encryptBytes(key, plain, { chunkSize: 32 });
    await expect(decryptBytes(generateKey(), sealed)).rejects.toBeInstanceOf(CryptoFormatError);

    const flipped = sealed.slice();
    flipped[40] = (flipped[40] as number) ^ 1;
    await expect(decryptBytes(key, flipped)).rejects.toBeInstanceOf(CryptoFormatError);

    const headerFlip = sealed.slice();
    headerFlip[10] = (headerFlip[10] as number) ^ 1; // nonce prefix is authenticated via the AAD + IV
    await expect(decryptBytes(key, headerFlip)).rejects.toBeInstanceOf(CryptoFormatError);

    // Dropping the final chunk must not look like a shorter valid file.
    const wire = 32 + 16;
    await expect(decryptBytes(key, sealed.slice(0, 16 + wire * 3))).rejects.toBeInstanceOf(CryptoFormatError);

    // Swapping two full chunks is detected through the counter in nonce + AAD.
    const swapped = sealed.slice();
    swapped.set(sealed.subarray(16, 16 + wire), 16 + wire);
    swapped.set(sealed.subarray(16 + wire, 16 + 2 * wire), 16);
    await expect(decryptBytes(key, swapped)).rejects.toBeInstanceOf(CryptoFormatError);

    await expect(decryptBytes(key, bytes(64))).rejects.toBeInstanceOf(CryptoFormatError);
    await expect(decryptBytes(key, new Uint8Array(3))).rejects.toBeInstanceOf(CryptoFormatError);
  });

  it('validates key size, encodes keys, and honours an injected provider', async () => {
    await expect(encryptBytes(new Uint8Array(16), bytes(4))).rejects.toBeInstanceOf(CryptoFormatError);
    expect(keyFromBase64Url(keyToBase64Url(key))).toEqual(key);
    expect(() => keyFromBase64Url('short')).toThrow(CryptoFormatError);

    let randomCalls = 0;
    let subtleCalls = 0;
    const provider: CryptoProvider = {
      getRandomValues: (a) => {
        randomCalls++;
        return crypto.getRandomValues(a as never) as never;
      },
      subtle: new Proxy(crypto.subtle, {
        get(target, prop) {
          subtleCalls++;
          const v = Reflect.get(target, prop, target) as unknown;
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      }),
    };
    const k = generateKey({ provider });
    const sealed = await encryptBytes(k, bytes(10), { provider });
    expect(await decryptBytes(k, sealed, { provider })).toEqual(bytes(10));
    expect(randomCalls).toBeGreaterThan(1);
    expect(subtleCalls).toBeGreaterThan(0);
  });
});

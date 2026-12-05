import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64, canonicalJson } from './encoding.js';
import {
  generateKeyPair,
  jobSignatureString,
  publicKeyFromSecret,
  sha256Hex,
  signJob,
  verifyJobSignature,
  verifyMessage,
} from './signing.js';

const job = { id: 'j1', message_id: 'm1', kind: 'chat', payload: { prompt: '안녕', engine: 'ollama' } };

describe('encoding', () => {
  it('base64 round trips for all remainders', () => {
    for (let n = 0; n < 40; n++) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 255);
      expect(Array.from(base64ToBytes(bytesToBase64(b)))).toEqual(Array.from(b));
    }
  });
  it('matches Buffer base64', () => {
    const b = new Uint8Array([0, 1, 2, 250, 251, 252, 253]);
    expect(bytesToBase64(b)).toBe(Buffer.from(b).toString('base64'));
  });
  it('rejects invalid base64', () => {
    expect(() => base64ToBytes('a$b=')).toThrow();
  });
  it('canonicalJson sorts keys deeply and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: undefined } })).toBe(
      '{"a":{"d":[3,{"y":2,"z":1}]},"b":1}',
    );
  });
});

describe('sha256Hex', () => {
  it('known vector', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('job signatures', () => {
  it('canonical string format', () => {
    const s = jobSignatureString(job);
    const [id, mid, kind, hash] = s.split('|');
    expect([id, mid, kind]).toEqual(['j1', 'm1', 'chat']);
    expect(hash).toBe(sha256Hex('{"engine":"ollama","prompt":"안녕"}'));
  });
  it('null message_id is encoded as empty string', () => {
    const s = jobSignatureString({ ...job, message_id: null });
    expect(s.split('|')[1]).toBe('');
    expect(s).toBe(jobSignatureString({ ...job, message_id: '' }));
  });
  it('payload key order does not matter (jsonb)', () => {
    const reordered = { ...job, payload: { engine: 'ollama', prompt: '안녕' } };
    expect(jobSignatureString(reordered)).toBe(jobSignatureString(job));
  });
  it('sign / verify round trip', () => {
    const kp = generateKeyPair();
    const sig = signJob(job, kp.secretKey);
    expect(verifyJobSignature(job, sig, kp.publicKey)).toBe(true);
    expect(publicKeyFromSecret(kp.secretKey)).toBe(kp.publicKey);
  });
  it('detects tampering with each field', () => {
    const kp = generateKeyPair();
    const sig = signJob(job, kp.secretKey);
    for (const bad of [
      { ...job, id: 'j2' },
      { ...job, message_id: 'm2' },
      { ...job, kind: 'handoff' },
      { ...job, payload: { prompt: '안녕!', engine: 'ollama' } },
    ]) {
      expect(verifyJobSignature(bad, sig, kp.publicKey)).toBe(false);
    }
  });
  it('rejects wrong key and malformed input without throwing', () => {
    const a = generateKeyPair();
    const b = generateKeyPair();
    const sig = signJob(job, a.secretKey);
    expect(verifyJobSignature(job, sig, b.publicKey)).toBe(false);
    expect(verifyMessage('x', '!!!', a.publicKey)).toBe(false);
    expect(verifyMessage('x', sig, 'short')).toBe(false);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { SecretVault } from '../src/secrets/vault.js';

const vals = { name: '홍길동', phone: '01012345678' };
const storedSize = (v: SecretVault) => (v as unknown as { stored: Map<string, unknown> }).stored.size;

describe('SecretVault', () => {
  it('submit resolves wait with an entry holding no values', async () => {
    const v = new SecretVault();
    const w = v.wait('s1', 'r1', 5000);
    expect(v.submit('s1', { method: 'kakao', values: vals })).toBe(true);
    const r = await w;
    expect(r.kind).toBe('submitted');
    if (r.kind !== 'submitted') return;
    expect(r.entry.method).toBe('kakao');
    expect(r.entry.fields).toEqual(['name', 'phone']);
    expect(v.value(r.entry.ref, 'name')).toBe('홍길동');
    const json = JSON.stringify(r);
    expect(json).not.toContain('홍길동');
    expect(json).not.toContain('01012345678');
  });

  it('second submit on the same surface is rejected', async () => {
    const v = new SecretVault();
    const w = v.wait('s1', 'r1', 5000);
    expect(v.submit('s1', { values: vals })).toBe(true);
    expect(v.submit('s1', { values: { name: 'other' } })).toBe(false);
    const r = await w;
    if (r.kind !== 'submitted') throw new Error('x');
    expect(v.value(r.entry.ref, 'name')).toBe('홍길동');
    expect(storedSize(v)).toBe(1);
  });

  it('submit after wait timed out is rejected and stores nothing', async () => {
    vi.useFakeTimers();
    try {
      const v = new SecretVault();
      const w = v.wait('s1', 'r1', 1000);
      await vi.advanceTimersByTimeAsync(1001);
      expect((await w).kind).toBe('timeout');
      expect(v.submit('s1', { values: vals })).toBe(false);
      expect(storedSize(v)).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('invalid resolves wait as invalid and stores nothing', async () => {
    const v = new SecretVault();
    const w = v.wait('s1', 'r1', 5000);
    expect(v.invalid('s1')).toBe(true);
    expect(await w).toEqual({ kind: 'invalid' });
    expect(v.invalid('s1')).toBe(false);
    expect(storedSize(v)).toBe(0);
  });

  it('abortRun ends that run\'s waits as aborted and wipes its refs, leaving other runs alone', async () => {
    const v = new SecretVault();
    const a = v.wait('a', 'r1', 1000);
    const b = v.wait('b', 'r2', 1000);
    const c = v.wait('c', 'r1', 1000);
    v.submit('c', { values: { name: 'x' } });
    const done = await c;
    v.abortRun('r1');
    expect(await a).toEqual({ kind: 'aborted' });
    expect(v.isWaiting('a')).toBe(false);
    expect(v.isWaiting('b')).toBe(true);
    if (done.kind === 'submitted') expect(v.value(done.entry.ref, 'name')).toBeNull();
    v.cancel('b');
    await b;
  });

  it('isWaiting is true only while a call waits', async () => {
    const v = new SecretVault();
    expect(v.isWaiting('s1')).toBe(false);
    const w = v.wait('s1', 'r', 1000);
    expect(v.isWaiting('s1')).toBe(true);
    v.cancel('s1');
    await w;
    expect(v.isWaiting('s1')).toBe(false);
  });

  it('cancel and abort resolve the wait', async () => {
    const v = new SecretVault();
    const w = v.wait('s1', 'r1', 5000);
    expect(v.cancel('s1')).toBe(true);
    expect(await w).toEqual({ kind: 'cancelled' });
    const ac = new AbortController();
    const w2 = v.wait('s2', 'r1', 5000, ac.signal);
    ac.abort();
    expect(await w2).toEqual({ kind: 'aborted' });
  });

  it('value expires after the ttl', async () => {
    let t = 1_000_000;
    const v = new SecretVault({ now: () => t });
    const w = v.wait('s1', 'r1', 5000);
    v.submit('s1', { values: vals });
    const r = await w;
    if (r.kind !== 'submitted') throw new Error('x');
    expect(v.value(r.entry.ref, 'name')).toBe('홍길동');
    t += 601_000;
    expect(v.value(r.entry.ref, 'name')).toBeNull();
  });

  it('wipeRun drops only that run', async () => {
    const v = new SecretVault();
    const a = v.wait('s1', 'r1', 5000);
    v.submit('s1', { values: vals });
    const b = v.wait('s2', 'r2', 5000);
    v.submit('s2', { values: vals });
    const ra = await a;
    const rb = await b;
    if (ra.kind !== 'submitted' || rb.kind !== 'submitted') throw new Error('x');
    v.wipeRun('r1');
    expect(v.value(ra.entry.ref, 'name')).toBeNull();
    expect(v.value(rb.entry.ref, 'name')).toBe('홍길동');
  });

  it('a newer submitted wait for the same run wipes its earlier refs', async () => {
    const v = new SecretVault();
    const a = v.wait('s1', 'r1', 5000);
    v.submit('s1', { values: vals });
    const ra = await a;
    const b = v.wait('s2', 'r1', 5000);
    v.submit('s2', { values: { name: '새이름' } });
    const rb = await b;
    if (ra.kind !== 'submitted' || rb.kind !== 'submitted') throw new Error('x');
    expect(v.value(ra.entry.ref, 'name')).toBeNull();
    expect(v.value(rb.entry.ref, 'name')).toBe('새이름');
  });

  it('drops empty values and unknown keys', async () => {
    const v = new SecretVault();
    const w = v.wait('s1', 'r1', 5000);
    v.submit('s1', { values: { name: '', phone: '010', evil: 'x' } as never });
    const r = await w;
    if (r.kind !== 'submitted') throw new Error('x');
    expect(r.entry.fields).toEqual(['phone']);
    expect(v.value(r.entry.ref, 'name')).toBeNull();
    expect(v.value(r.entry.ref, 'evil' as never)).toBeNull();
  });
});

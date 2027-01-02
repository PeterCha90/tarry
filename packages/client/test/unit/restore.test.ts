import { describe, expect, it, vi } from 'vitest';
import type { StorageFile } from '@tarry/shared';
import { createRestoreResponder, heldTransferId, isRestoreTransfer, pickBulkRestore } from '../../src/restore.js';

const row = (o = {}) => ({ id: 'f1', transfer_id: 't1', file_name: 'a.jpg', mime_type: 'image/jpeg', size: 3, restore_requested_at: '2027-01-02T00:00:00Z', restored_at: null, ...o }) as StorageFile;
const index = () => { const m = new Map<string, string>(); return { get: (k: string) => m.get(k), set: (k: string, v: string) => void m.set(k, v) }; };
const deps = (o = {}) => ({
  listFiles: vi.fn(async () => [row()]), readCopy: vi.fn(async () => new Uint8Array([1, 2, 3])),
  upload: vi.fn(async () => 't2'), keepCopy: vi.fn(async () => {}), complete: vi.fn(async () => row({ transfer_id: 't2', restore_requested_at: null })),
  sealedSize: (n: number) => n + 32, ...o,
});

describe('sending a file again', () => {
  it('remembers the id a copy was held under and finds it after the row moved on', async () => {
    const ix = index();
    expect(await heldTransferId(row(), (id) => id === 't1', ix)).toBe('t1');
    expect(await heldTransferId(row({ transfer_id: 't9' }), (id) => id === 't1', ix)).toBe('t1');
    expect(await heldTransferId(row({ transfer_id: 't9' }), () => false, ix)).toBeNull();
  });

  it('asks only for note pictures with no copy, no live transfer and no pending request', async () => {
    const files = [row({ id: 'have', transfer_id: 'h', restore_requested_at: null }), row({ id: 'live', transfer_id: 'l', restore_requested_at: null }),
      row({ id: 'asked', transfer_id: 'a' }), row({ id: 'want', transfer_id: 'w', restore_requested_at: null }), row({ id: 'plain', transfer_id: 'p', restore_requested_at: null })];
    const got = await pickBulkRestore({ noteFileIds: ['have', 'live', 'asked', 'want', 'gone'], files, now: Date.parse('2027-01-02T00:00:00Z'),
      transfers: [{ id: 'l', expires_at: '2027-01-03T00:00:00Z' }, { id: 'w', expires_at: '2027-01-01T00:00:00Z' }], isHeld: async (f) => f.id === 'have' });
    expect(got).toEqual(['want']);
  });

  it('stops at 200, not counting what is already asked for', async () => {
    const files = [...Array(50)].map((_, i) => row({ id: `a${i}` })).concat([...Array(250)].map((_, i) => row({ id: `n${i}`, restore_requested_at: null })));
    const got = await pickBulkRestore({ noteFileIds: files.map((f) => f.id), files, transfers: [], isHeld: async () => false, now: 0 });
    expect(got).toHaveLength(200);
    expect(got[0]).toBe('n0');
  });

  it('answers a request once', async () => {
    const d = deps();
    const r = createRestoreResponder(d);
    expect(await r.run()).toBe(1);
    expect(d.keepCopy).toHaveBeenCalledWith('t2', expect.anything(), new Uint8Array([1, 2, 3]));
    expect(d.complete).toHaveBeenCalledWith('f1', 't2');
    expect(await r.run()).toBe(0);
    expect(d.upload).toHaveBeenCalledTimes(1);
  });

  it.each([['no copy', null], ['truncated', new Uint8Array([1])], ['empty', new Uint8Array()]])('uploads nothing for %s', async (_n, copy) => {
    const d = deps({ readCopy: async () => copy });
    expect(await createRestoreResponder(d).run()).toBe(0);
    expect(d.upload).not.toHaveBeenCalled();
  });

  it('accepts a recorded sealed size, and any non-empty copy when the size is unknown (0)', async () => {
    for (const size of [35, 0]) expect(await createRestoreResponder(deps({ listFiles: async () => [row({ size })] })).run()).toBe(1);
  });

  it('is not an error when another device closed the request first', async () => {
    const d = deps({ complete: vi.fn(async () => null) });
    const r = createRestoreResponder(d);
    expect(await r.run()).toBe(0);
    await r.run();
    expect(d.upload).toHaveBeenCalledTimes(1);
  });

  it('tries a failed request again only after retry()', async () => {
    const upload = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('t2');
    const r = createRestoreResponder(deps({ upload }));
    expect(await r.run()).toBe(0);
    expect(await r.run()).toBe(0);
    r.retry();
    expect(await r.run()).toBe(1);
  });

  it('uploads one file at a time', async () => {
    let now = 0, most = 0;
    const upload = async () => { most = Math.max(most, ++now); await Promise.resolve(); now--; return 't2'; };
    const r = createRestoreResponder(deps({ listFiles: async () => [row(), row({ id: 'f2' })], upload }));
    await Promise.all([r.run(), r.run()]);
    expect(most).toBe(1);
  });

  it('stops when reset mid-pass (the account changed)', async () => {
    let r: ReturnType<typeof createRestoreResponder>;
    const d = deps({ readCopy: async () => { r.reset(); return new Uint8Array([1, 2, 3]); } });
    r = createRestoreResponder(d);
    expect(await r.run()).toBe(0);
    expect(d.upload).not.toHaveBeenCalled();
  });

  it('tells a restore upload from a new file', () => {
    const t = { id: 't2', file_name: 'a.jpg' };
    expect(isRestoreTransfer(t, [row({ transfer_id: 't2', restored_at: '2027-01-02T00:00:00Z', restore_requested_at: null })])).toBe(true);
    expect(isRestoreTransfer(t, [row()])).toBe(true); // request still open, same name
    expect(isRestoreTransfer(t, [row({ transfer_id: 't2', restore_requested_at: null })])).toBe(false);
  });

  it('runs one more pass for a call that came during a pass', async () => {
    const listFiles = vi.fn(async () => [row()]);
    const r = createRestoreResponder(deps({ listFiles }));
    await Promise.all([r.run(), r.run()]);
    expect(listFiles).toHaveBeenCalledTimes(2);
  });

  it('starts over after reset, even for a request it had answered', async () => {
    const r = createRestoreResponder(deps());
    await r.run();
    r.reset();
    expect(await r.run()).toBe(1);
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { StorageFile } from '@tarry/shared';
import { RESTORE_MATCH_WINDOW_MS, createRestoreResponder, heldTransferId, isRestoreTransfer, pickBulkRestore } from '../../src/restore.js';

const row = (o = {}) => ({ id: 'f1', transfer_id: 't1', file_name: 'a.jpg', mime_type: 'image/jpeg', size: 3, restore_requested_at: '2027-01-02T00:00:00Z', restored_at: null, ...o }) as StorageFile;
const index = () => { const m = new Map<string, string>(); return { get: (k: string) => m.get(k), set: (k: string, v: string) => void m.set(k, v) }; };
const deps = (o = {}) => ({
  listFiles: vi.fn(async () => [row()]), readCopy: vi.fn(async () => new Uint8Array([1, 2, 3])),
  upload: vi.fn(async () => 't2'), keepCopy: vi.fn(async () => {}), complete: vi.fn(async () => row({ transfer_id: 't2', restore_requested_at: null })),
  remove: vi.fn(async () => {}), sealedSize: (n: number) => n + 32, ...o,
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

  const at = '2027-01-02T00:00:00Z';
  const after = (ms: number) => new Date(Date.parse(at) + ms).toISOString();
  // 16 bytes of header and 16 of tag around the 3 bytes of row()
  const upload = (o = {}) => ({ id: 't3', file_name: 'a.jpg', size: 35, created_at: after(60_000), ...o });
  const closed = (o = {}) => row({ transfer_id: 't2', restored_at: at, restore_requested_at: null, ...o });

  it('lets the row that owns an upload decide', () => {
    expect(isRestoreTransfer(upload({ id: 't2' }), [closed()])).toBe(true);
    expect(isRestoreTransfer(upload({ id: 'new' }), [row({ id: 'f2', transfer_id: 'new', restore_requested_at: null }), row()])).toBe(false);
  });

  it.each([[3], [35]])('takes an upload of %i bytes with the name of an open request for a re-send', (size) => {
    expect(isRestoreTransfer(upload({ size }), [row()])).toBe(true);
  });

  it('does not take a file of another size or name for a re-send', () => {
    expect(isRestoreTransfer(upload({ size: 36 }), [row()])).toBe(false);
    expect(isRestoreTransfer(upload({ file_name: 'b.jpg' }), [row()])).toBe(false);
  });

  it('accepts any size for a row that records none', () => {
    expect(isRestoreTransfer(upload({ size: 999 }), [row({ size: 0 })])).toBe(true);
  });

  it('knows the exact sealed length of a file of more than one chunk', () => {
    const size = 1024 * 1024 + 1;
    expect(isRestoreTransfer(upload({ size: 16 + size + 32 }), [row({ size })])).toBe(true);
    expect(isRestoreTransfer(upload({ size: 16 + size + 16 }), [row({ size })])).toBe(false);
  });

  it('takes a second upload of a request just closed for a re-send, for ten minutes', () => {
    expect(RESTORE_MATCH_WINDOW_MS).toBe(600_000);
    expect(isRestoreTransfer(upload(), [closed()])).toBe(true);
    expect(isRestoreTransfer(upload({ created_at: after(-60_000) }), [closed()])).toBe(true);
    expect(isRestoreTransfer(upload({ created_at: after(11 * 60_000) }), [closed()])).toBe(false);
  });

  it('removes the upload that lost to another device', async () => {
    const d = deps({ complete: vi.fn(async () => null), remove: vi.fn(async () => { throw new Error('offline'); }) });
    expect(await createRestoreResponder(d).run()).toBe(0);
    expect(d.remove).toHaveBeenCalledWith('t2');
  });

  it('keeps the upload that answered', async () => {
    const d = deps();
    await createRestoreResponder(d).run();
    expect(d.remove).not.toHaveBeenCalled();
  });

  it.each([
    ['closed', [row({ restore_requested_at: null })]],
    ['asked again', [row({ restore_requested_at: '2027-01-02T00:05:00Z' })]],
    ['deleted', []],
  ])('uploads nothing when the request was %s since the list was read', async (_n, now) => {
    const d = deps({ listFiles: vi.fn().mockResolvedValueOnce([row()]).mockResolvedValue(now) });
    expect(await createRestoreResponder(d).run()).toBe(0);
    expect(d.upload).not.toHaveBeenCalled();
  });

  it('aborts the upload on reset and removes one that finished anyway', async () => {
    let r: ReturnType<typeof createRestoreResponder>;
    let signal: AbortSignal | undefined;
    const d = deps({ upload: vi.fn(async (_f: StorageFile, _b: Uint8Array, s: AbortSignal) => { signal = s; r.reset(); return 't2'; }) });
    r = createRestoreResponder(d);
    expect(await r.run()).toBe(0);
    expect(signal?.aborted).toBe(true);
    expect(d.keepCopy).not.toHaveBeenCalled();
    expect(d.complete).not.toHaveBeenCalled();
    expect(d.remove).toHaveBeenCalledWith('t2');
  });

  it('tries the id a file was created with before a remembered one', async () => {
    const ix = index();
    ix.set('f1', 'old');
    const file = row({ transfer_id: 't9', origin_transfer_id: 't1' });
    expect(await heldTransferId(file, (id) => id === 't1' || id === 'old', ix)).toBe('t1');
    expect(await heldTransferId(file, () => true, ix)).toBe('t9');
  });

  it('runs one more pass for a call that came during a pass', async () => {
    const listFiles = vi.fn(async () => [row()]);
    const r = createRestoreResponder(deps({ listFiles }));
    await Promise.all([r.run(), r.run()]);
    // a list for each pass, and one before the only upload
    expect(listFiles).toHaveBeenCalledTimes(3);
  });

  it('starts over after reset, even for a request it had answered', async () => {
    const r = createRestoreResponder(deps());
    await r.run();
    r.reset();
    expect(await r.run()).toBe(1);
  });
});

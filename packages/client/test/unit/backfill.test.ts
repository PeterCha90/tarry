import { describe, expect, it, vi } from 'vitest';
import type { StorageFile } from '@tarry/shared';
import { backfillMissingFiles, type BackfillDeps } from '../../src/backfill.js';

const file = (id: string, size = 3): StorageFile => ({
  id: `row-${id}`,
  user_id: 'user-1',
  folder_id: null,
  transfer_id: id,
  file_name: `${id}.txt`,
  mime_type: 'text/plain',
  size,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
});
const bytes = new Uint8Array([1, 2, 3]);
// stands for the real one, which lives next to the sealing code
const sealedSize = (plain: number) => plain + 100;

function deps(over: Partial<BackfillDeps> = {}) {
  let uploading = 0;
  let peak = 0;
  const relay = {
    missing: vi.fn(async (ids: readonly string[]) => ids.filter((i) => i !== 'a')),
    restore: vi.fn(async (id: string) => {
      peak = Math.max(peak, ++uploading);
      await new Promise((r) => setTimeout(r, 1));
      uploading -= 1;
      if (id === 'd') throw new Error('upload failed');
      return { id };
    }),
  };
  const readLocal = vi.fn(async (f: StorageFile) => (f.transfer_id === 'c' ? null : bytes));
  const files = [file('a'), file('b'), file('c'), file('d'), file('e', 4)];
  return { all: { files, relay, readLocal, sealedSize, ...over } satisfies BackfillDeps, relay, readLocal, peak: () => peak };
}

describe('backfillMissingFiles', () => {
  it('re-uploads what only this device has and reports the rest', async () => {
    const d = deps();
    await expect(backfillMissingFiles(d.all)).resolves.toEqual({ restored: ['b'], notFound: ['c', 'e'], failed: ['d'] });
    expect(d.readLocal.mock.calls.map((c) => c[0].transfer_id)).toEqual(['b', 'c', 'd', 'e']);
    expect(d.relay.restore).toHaveBeenCalledWith('b', { data: bytes, fileName: 'b.txt', mimeType: 'text/plain', retain: true });
    expect(d.peak()).toBe(1);
  });

  it('counts already_exists as restored', async () => {
    const d = deps();
    d.relay.restore.mockRejectedValue({ code: 'already_exists', status: 409 });
    await expect(backfillMissingFiles(d.all)).resolves.toMatchObject({ restored: ['b', 'd'], failed: [] });
  });

  it('counts already_exists wrapped as a cause', async () => {
    const d = deps();
    d.relay.restore.mockRejectedValue(new Error('upload', { cause: { code: 'already_exists' } }));
    d.relay.restore.mockRejectedValueOnce({ code: 'unknown', cause: { code: 'already_exists' } });
    await expect(backfillMissingFiles(d.all)).resolves.toMatchObject({ restored: ['b', 'd'], failed: [] });
  });

  it('rejects when the relay cannot say what is missing, without reading or uploading', async () => {
    const d = deps();
    d.relay.missing.mockRejectedValue({ status: 404 });
    await expect(backfillMissingFiles(d.all)).rejects.toEqual({ status: 404 });
    expect(d.readLocal).not.toHaveBeenCalled();
    expect(d.relay.restore).not.toHaveBeenCalled();
  });

  it('a second run has nothing left to do', async () => {
    const stored = new Set<string>();
    const relay = {
      missing: vi.fn(async (ids: readonly string[]) => ids.filter((i) => !stored.has(i))),
      restore: vi.fn(async (id: string) => {
        stored.add(id);
        return { id };
      }),
    };
    const d = deps({ files: [file('a'), file('b')], relay });
    await expect(backfillMissingFiles(d.all)).resolves.toMatchObject({ restored: ['a', 'b'] });
    await expect(backfillMissingFiles(d.all)).resolves.toEqual({ restored: [], notFound: [], failed: [] });
    expect(relay.restore).toHaveBeenCalledTimes(2);
  });

  it('stops at the next file when cancelled', async () => {
    const ac = new AbortController();
    const d = deps({ signal: ac.signal });
    d.relay.restore.mockImplementation(async (id: string) => {
      ac.abort();
      return { id };
    });
    await expect(backfillMissingFiles(d.all)).resolves.toEqual({ restored: ['b'], notFound: [], failed: [] });
    expect(d.readLocal).toHaveBeenCalledTimes(1);
  });

  it('does not ask the relay when there are no files', async () => {
    const d = deps({ files: [] });
    await expect(backfillMissingFiles(d.all)).resolves.toEqual({ restored: [], notFound: [], failed: [] });
    expect(d.relay.missing).not.toHaveBeenCalled();
  });

  it('takes a local copy that matches the recorded size as plain or as sealed (a file moved from a memo)', async () => {
    const d = deps({ files: [file('memo', sealedSize(3)), file('plain', 3), file('wrong', 4)], readLocal: async () => bytes });
    d.relay.missing.mockImplementation(async (ids) => [...ids]);
    await expect(backfillMissingFiles(d.all)).resolves.toEqual({ restored: ['memo', 'plain'], notFound: ['wrong'], failed: [] });
  });
});

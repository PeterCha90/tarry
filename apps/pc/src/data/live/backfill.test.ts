import { describe, expect, it, vi } from 'vitest';
import { RelayError, sealedSize } from '@tarry/relay/client';
import type { StorageFile } from '@tarry/shared';
import { createBackfill } from './backfill';

const file = (transfer_id: string, size = 2) => ({ id: `f-${transfer_id}`, transfer_id, size, file_name: 'a.bin', mime_type: null }) as StorageFile;

function setup(files: StorageFile[], missing: string[] = files.map((f) => f.transfer_id)) {
  const relay = { missing: vi.fn(async () => missing), restore: vi.fn(async (id: string) => ({ id })) };
  const readAttachment = vi.fn(async (id: string) => (id === 'have' ? { name: 'a.bin', bytes: new Uint8Array(2) } : null));
  const listFiles = vi.fn(async () => files);
  return { backfill: createBackfill({ listFiles, relay, readAttachment }), relay, readAttachment, listFiles };
}

describe('backfill of 저장소 files', () => {
  it('runs once per account and app run', async () => {
    const s = setup([file('have')]);
    await s.backfill.run('u1');
    await s.backfill.run('u1');
    expect(s.listFiles).toHaveBeenCalledTimes(1);
    await s.backfill.run('u2');
    expect(s.listFiles).toHaveBeenCalledTimes(2);
  });

  it('reads this PC’s copy by transfer id and lists the files nobody has', async () => {
    const s = setup([file('have'), file('lost')]);
    await s.backfill.run('u1');
    expect(s.readAttachment).toHaveBeenCalledWith('have');
    expect(s.relay.restore).toHaveBeenCalledWith('have', expect.objectContaining({ retain: true }));
    expect(s.backfill.notFound.getSnapshot()).toEqual(['lost']);
  });

  it('shows each account its own result', async () => {
    const s = setup([file('lost')]);
    await s.backfill.run('u1');
    s.backfill.reset();
    expect(s.backfill.notFound.getSnapshot()).toEqual([]);
    await s.backfill.run('u1');
    expect(s.backfill.notFound.getSnapshot()).toEqual(['lost']);
  });

  it('ends quietly against a relay that cannot answer', async () => {
    const s = setup([file('lost')]);
    s.relay.missing.mockRejectedValue(new RelayError(404, 'not_found', 'no route'));
    await expect(s.backfill.run('u1')).resolves.toBeUndefined();
    expect(s.backfill.notFound.getSnapshot()).toEqual([]);
  });

  it('restores a file moved from a memo, whose recorded size is the sealed one', async () => {
    const s = setup([file('have', sealedSize(2))]);
    await s.backfill.run('u1');
    expect(s.relay.restore).toHaveBeenCalledWith('have', expect.anything());
    const wrong = setup([file('have', sealedSize(2) + 1)]);
    await wrong.backfill.run('u1');
    expect(wrong.relay.restore).not.toHaveBeenCalled();
  });

  it('drops the mark once the server has the file again, and keeps it dropped', async () => {
    const s = setup([file('lost'), file('still')]);
    await s.backfill.run('u1');
    expect(s.backfill.notFound.getSnapshot()).toEqual(['lost', 'still']);
    s.relay.missing.mockResolvedValue(['still']);
    await s.backfill.recheck();
    expect(s.backfill.notFound.getSnapshot()).toEqual(['still']);
    // the next look at this account shows the corrected list, not the first answer
    await s.backfill.run('u1');
    expect(s.backfill.notFound.getSnapshot()).toEqual(['still']);
  });

  it('keeps the mark while the server cannot be asked', async () => {
    const s = setup([file('lost')]);
    await s.backfill.run('u1');
    s.relay.missing.mockRejectedValue(new Error('offline'));
    await s.backfill.recheck();
    expect(s.backfill.notFound.getSnapshot()).toEqual(['lost']);
  });
});

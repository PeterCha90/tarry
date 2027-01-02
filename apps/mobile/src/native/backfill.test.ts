import type { StorageFile } from '@tarry/shared';
import { sealedSize } from '@tarry/relay/client';
import { createBackfill, findLocalCopy } from './backfill';

const id = '0a1b2c3d-0000-4000-8000-000000000001';
const received = [
  { uri: 'file:///Tarry/0a1b2c3d-a.png', size: 10 },
  { uri: 'file:///Tarry/0a1b2c3d-b.png', size: 20 },
];

describe('this phone copy of a kept file', () => {
  it('matches the id prefix and the exact size', () => {
    expect(findLocalCopy({ transfer_id: id, size: 20 }, received)).toBe('file:///Tarry/0a1b2c3d-b.png');
    expect(findLocalCopy({ transfer_id: id, size: 30 }, received)).toBeNull();
    expect(findLocalCopy({ transfer_id: '9a1b2c3d-0000-4000-8000-000000000001', size: 20 }, received)).toBeNull();
  });

  it('takes the recorded size of a memo file, which is the sealed one', () => {
    expect(findLocalCopy({ transfer_id: id, size: sealedSize(20) }, received)).toBe('file:///Tarry/0a1b2c3d-b.png');
    expect(findLocalCopy({ transfer_id: id, size: sealedSize(20) + 1 }, received)).toBeNull();
  });
});

describe('uploading missing files again', () => {
  const file = (transfer_id: string, size = 3) => ({ transfer_id, size, file_name: 'a.png', mime_type: 'image/png' }) as StorageFile;

  function setup() {
    const world = { userId: 'u1' as string | null };
    const missing = jest.fn(async (ids: readonly string[]) => [...ids]);
    const restore = jest.fn(async (transferId: string) => ({ id: transferId }));
    const listFiles = jest.fn(async () => [file('have'), file('gone')]);
    const onNotFound = jest.fn();
    const backfill = createBackfill({
      userId: () => world.userId,
      relay: () => ({ missing, restore }),
      listFiles,
      readLocal: async (f) => (f.transfer_id === 'have' ? new Uint8Array(3) : null),
      onNotFound,
    });
    return { world, backfill, missing, restore, listFiles, onNotFound };
  }

  it('restores what this phone has and reports the rest, once per account per launch', async () => {
    const s = setup();
    await s.backfill.run();
    await s.backfill.run();
    expect(s.listFiles).toHaveBeenCalledTimes(1);
    expect(s.restore).toHaveBeenCalledTimes(1);
    expect(s.restore).toHaveBeenCalledWith('have', expect.objectContaining({ fileName: 'a.png', retain: true }));
    expect(s.onNotFound).toHaveBeenCalledWith(['gone']);
    s.world.userId = 'u2';
    await s.backfill.run();
    expect(s.listFiles).toHaveBeenCalledTimes(2);
  });

  it('ends quietly on a relay that does not know the question', async () => {
    const s = setup();
    s.missing.mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }));
    await expect(s.backfill.run()).resolves.toBeUndefined();
    expect(s.onNotFound).not.toHaveBeenCalled();
  });

  it('stops and reports nothing when the account changes in the middle', async () => {
    const s = setup();
    s.restore.mockImplementation(async (transferId) => {
      s.backfill.reset();
      return { id: transferId };
    });
    await s.backfill.run();
    expect(s.onNotFound).not.toHaveBeenCalled();
  });

  it('restores a copy under the sealed size a memo file recorded, not under another', async () => {
    const s = setup();
    s.listFiles.mockResolvedValue([file('have', sealedSize(3)), file('gone', sealedSize(3))]);
    await s.backfill.run();
    expect(s.restore).toHaveBeenCalledWith('have', expect.anything());
    expect(s.onNotFound).toHaveBeenCalledWith(['gone']);
    s.restore.mockClear();
    s.world.userId = 'u2';
    s.listFiles.mockResolvedValue([file('have', sealedSize(3) + 1)]);
    await s.backfill.run();
    expect(s.restore).not.toHaveBeenCalled();
  });
});

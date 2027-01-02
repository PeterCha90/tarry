import { describe, expect, it, vi } from 'vitest';
import { createBrowserNative } from '../../native/bridge';
import { createServices } from './services';

const T1 = '11111111-1111-4111-8111-111111111111';
const settings = { patch: vi.fn(), getSnapshot: () => ({ receivedTransferIds: [], shownNotificationIds: [] }) };
const transfer = { id: T1, file_name: 'p.pdf', size: 1, created_at: '2026-12-31T00:00:00Z', target_device_ids: ['dev'], acked_device_ids: [], expires_at: new Date(Date.now() + 3600_000).toISOString() };

function sweepSetup(listFiles: () => Promise<unknown[]>) {
  const native = { ...createBrowserNative(), saveDownload: vi.fn(async () => '/d'), notify: vi.fn(async () => undefined), keepAttachment: vi.fn(async () => undefined) };
  const relay = { fetchFile: vi.fn(async () => ({ bytes: new Uint8Array([9]), fileName: 'p.pdf' })), ack: vi.fn(async () => undefined) };
  const services = createServices({
    sdk: { files: { listTransfers: async () => [transfer] }, storage: { listFiles } },
    native,
    settings,
    getDeviceId: () => 'dev',
    relay,
  } as never);
  return { services, native, relay };
}

describe('incoming sweep', () => {
  it('receives nothing while the file list cannot be read, and does on the next sweep', async () => {
    const listFiles = vi.fn(async (): Promise<unknown[]> => []);
    listFiles.mockRejectedValueOnce(new Error('offline'));
    const { services, native, relay } = sweepSetup(listFiles);
    expect(await services.sweepIncomingFiles()).toBe(0);
    expect(relay.fetchFile).not.toHaveBeenCalled();
    expect(relay.ack).not.toHaveBeenCalled();
    expect(native.saveDownload).not.toHaveBeenCalled();
    expect(native.notify).not.toHaveBeenCalled();
    expect(await services.sweepIncomingFiles()).toBe(1);
  });

  it('marks a copy whose row moved to it while it was being saved', async () => {
    const listFiles = vi.fn(async (): Promise<unknown[]> => [{ id: 'f1', transfer_id: T1, origin_transfer_id: null, file_name: 'p.pdf', size: 1 }]);
    // the row still points at the old transfer when the sweep looks
    listFiles.mockResolvedValueOnce([{ id: 'f1', transfer_id: 'old', origin_transfer_id: null, file_name: 'p.pdf', size: 1 }]);
    const { services, native } = sweepSetup(listFiles);
    await services.sweepIncomingFiles();
    expect(native.keepAttachment).toHaveBeenCalledWith(T1);
  });
});

describe('another user signs in without a sign-out', () => {
  it('stops what ran for the first one and starts for the second', async () => {
    const off = vi.fn();
    const addListener = vi.fn(() => off);
    const requestRestores = vi.fn(async () => undefined);
    const query: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'not', 'gte', 'order', 'limit']) query[m] = () => query;
    query.then = (done: (v: unknown) => unknown) => done({ data: [], error: null });
    const channel = { on: () => channel, subscribe: () => undefined };
    const topics: string[] = [];
    const services = createServices({
      sdk: {
        supabase: { from: () => query },
        realtime: { addListener },
        files: { listTransfers: async () => [] },
        notepad: { pictureFileIds: async () => ['p1'] },
        storage: { listFiles: async () => [{ id: 'p1', transfer_id: 't1', origin_transfer_id: null, file_name: 'a', size: 1 }], requestRestores },
      },
      native: createBrowserNative(),
      settings,
      getDeviceId: () => 'dev',
      relay: {},
      notifyClient: { channel: (topic: string) => (topics.push(topic), channel), removeAllChannels: async () => undefined },
    } as never);
    await services.start('u1');
    await services.start('u1');
    await vi.waitFor(() => expect(requestRestores).toHaveBeenCalledTimes(1));
    expect(off).not.toHaveBeenCalled();

    await Promise.all([services.start('u2'), services.start('u2')]);
    expect(off).toHaveBeenCalledTimes(1);
    expect(addListener).toHaveBeenCalledTimes(2);
    expect(topics.at(-1)).toContain('u2');
    await vi.waitFor(() => expect(requestRestores).toHaveBeenCalledTimes(2));
  });
});

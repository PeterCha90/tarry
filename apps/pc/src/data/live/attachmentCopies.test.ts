import { describe, expect, it, vi } from 'vitest';
import type { ChatItem } from '@tarry/client';
import { createBrowserNative } from '../../native/bridge';
import { createServices, incomingFileAction } from './services';
import { toChatMessages, uploadAttachments } from './liveClient';

const T1 = '11111111-1111-4111-8111-111111111111';

describe('uploadAttachments', () => {
  it('keeps a copy under the transfer id before returning', async () => {
    const native = createBrowserNative();
    const file = new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' });
    const ids = await uploadAttachments([file], async () => ({ transferId: T1 }), native);
    expect(ids).toEqual([T1]);
    const kept = await native.readAttachment(T1);
    expect(kept?.name).toBe('a.png');
    expect(Array.from(kept?.bytes ?? [])).toEqual([1, 2, 3]);
  });

  it('writes no copy for 보관소 (no native given)', async () => {
    const native = createBrowserNative();
    await uploadAttachments([new File(['x'], 'n.md')], async () => ({ transferId: T1 }), null);
    expect(await native.readAttachment(T1)).toBeNull();
  });

  it('a failed copy rejects the send', async () => {
    const native = { saveAttachment: vi.fn().mockRejectedValue(new Error('disk full')) };
    await expect(uploadAttachments([new File(['x'], 'n.md')], async () => ({ transferId: T1 }), native)).rejects.toThrow('disk full');
  });
});

describe('incoming sweep', () => {
  const setup = (saveAttachment: (...a: unknown[]) => Promise<string>) => {
    const order: string[] = [];
    const native = { ...createBrowserNative(), saveDownload: vi.fn(async () => (order.push('download'), '/d')), saveAttachment: vi.fn(async (...a: unknown[]) => (order.push('attachment'), saveAttachment(...a))), notify: vi.fn(async () => undefined) };
    const relay = { fetchFile: vi.fn(async () => ({ bytes: new Uint8Array([9]), fileName: 'p.pdf' })), ack: vi.fn(async () => (order.push('ack'), undefined)) };
    const transfer = { id: T1, file_name: 'p.pdf', target_device_ids: ['dev'], acked_device_ids: [], expires_at: new Date(Date.now() + 3600_000).toISOString() };
    const settings = { patch: vi.fn(), getSnapshot: () => ({ receivedTransferIds: [] }) };
    const services = createServices({
      sdk: { files: { listTransfers: async () => [transfer] } },
      native,
      settings,
      getDeviceId: () => 'dev',
      relay,
    } as never);
    return { services, native, relay, order };
  };

  it('keeps the local copy before it acks', async () => {
    const { services, native, relay, order } = setup(async () => '/a');
    expect(await services.sweepIncomingFiles()).toBe(1);
    expect(native.saveAttachment).toHaveBeenCalledWith(T1, 'p.pdf', new Uint8Array([9]));
    expect(order).toEqual(['download', 'attachment', 'ack']);
    expect(relay.ack).toHaveBeenCalledTimes(1);
  });

  it('does not ack when the copy fails', async () => {
    const { services, relay } = setup(async () => {
      throw new Error('no space');
    });
    expect(await services.sweepIncomingFiles()).toBe(0);
    expect(relay.ack).not.toHaveBeenCalled();
  });
});

describe('incomingFileAction', () => {
  const kept = { expires_at: '9999-12-31T00:00:00.000Z' };
  const relayed = { expires_at: new Date(Date.now() + 3600_000).toISOString() };

  it('leaves kept files on the server unless this PC is the Core', () => {
    expect(incomingFileAction(kept, false)).toBe('skip');
    expect(incomingFileAction(kept, true)).toBe('keep_copy');
    expect(incomingFileAction(relayed, false)).toBe('download');
    expect(incomingFileAction(relayed, true)).toBe('download');
  });

  const sweep = async (isCoreHere: boolean) => {
    const native = { ...createBrowserNative(), saveDownload: vi.fn(async () => '/d'), saveAttachment: vi.fn(async () => '/a'), notify: vi.fn(async () => undefined) };
    const relay = { fetchFile: vi.fn(async () => ({ bytes: new Uint8Array([9]), fileName: 'p.pdf' })), ack: vi.fn(async () => undefined) };
    const services = createServices({
      sdk: { files: { listTransfers: async () => [{ id: T1, file_name: 'p.pdf', size: 1, target_device_ids: ['dev'], acked_device_ids: [], ...kept }] } },
      native,
      settings: { patch: vi.fn(), getSnapshot: () => ({ receivedTransferIds: [] }) },
      getDeviceId: () => 'dev',
      isCoreHere: () => isCoreHere,
      relay,
    } as never);
    await services.sweepIncomingFiles();
    return { native, relay };
  };

  it('keeps a quiet copy on the Core: no download, no notification', async () => {
    const { native, relay } = await sweep(true);
    expect(relay.fetchFile).toHaveBeenCalledWith(T1, expect.objectContaining({ quiet: true }));
    expect(native.saveAttachment).toHaveBeenCalledWith(T1, 'p.pdf', new Uint8Array([9]));
    expect(relay.ack).toHaveBeenCalledWith(T1, 'dev');
    expect(native.saveDownload).not.toHaveBeenCalled();
    expect(native.notify).not.toHaveBeenCalled();
  });

  it('fetches nothing for a kept file elsewhere', async () => {
    const { relay, native } = await sweep(false);
    expect(relay.fetchFile).not.toHaveBeenCalled();
    expect(relay.ack).not.toHaveBeenCalled();
    expect(native.saveAttachment).not.toHaveBeenCalled();
  });
});

describe('toChatMessages', () => {
  it('maps the ids on a user item to attachments, using known transfer rows', () => {
    const item = { key: 'm1', role: 'user', text: 'hi', status: 'complete', messageId: 'm1', runId: null, toolCalls: [], surfaces: null, surfaceIds: [], attachmentTransferIds: [T1, 'x'] } as unknown as ChatItem;
    const known = { id: T1, name: 'p.pdf', size: 5, mime: 'application/pdf' };
    const [m] = toChatMessages([item], [], 'c', 'u', () => 'now', new Map([[T1, known]]));
    expect(m?.attachments[0]).toEqual(known);
    expect(m?.attachments[1]).toMatchObject({ id: 'x', size: 0 });
  });
});

describe('answering restore requests (저장소)', () => {
  const T2 = '22222222-2222-4222-8222-222222222222';
  const row = (over: Record<string, unknown> = {}) => ({ id: 'f1', transfer_id: T1, file_name: 'plan.pdf', mime_type: 'application/pdf', size: 3, created_at: '2026-12-01T00:00:00Z', restore_requested_at: '2026-12-10T00:00:00Z', ...over });
  const setup = (files: unknown[]) => {
    const native = createBrowserNative();
    const send = vi.fn(async () => ({ transferId: T2 }));
    const completeRestore = vi.fn(async () => ({}));
    const onRestored = vi.fn();
    const services = createServices({
      sdk: { storage: { listFiles: async () => files, completeRestore }, files: { send } },
      native,
      settings: { patch: vi.fn(), getSnapshot: () => ({ receivedTransferIds: [] }) },
      getDeviceId: () => 'dev',
      relay: {},
      onRestored,
    } as never);
    return { services, native, send, completeRestore, onRestored };
  };

  it('uploads the copy this PC kept, keeps it under the new id too and points the entry at it', async () => {
    const { services, native, send, completeRestore, onRestored } = setup([row()]);
    await native.saveAttachment(T1, 'plan.pdf', new Uint8Array([1, 2, 3]));
    expect(await services.answerRestoreRequests()).toBe(1);
    expect(send).toHaveBeenCalledWith({ data: new Uint8Array([1, 2, 3]), fileName: 'plan.pdf', mimeType: 'application/pdf', retain: true });
    expect(Array.from((await native.readAttachment(T2))?.bytes ?? [])).toEqual([1, 2, 3]);
    expect(completeRestore).toHaveBeenCalledWith('f1', T2);
    expect(onRestored).toHaveBeenCalledTimes(1);
  });

  it('leaves a request alone when this PC has no copy, and entries nobody asked for', async () => {
    const { services, native, send, completeRestore, onRestored } = setup([row(), row({ id: 'f2', transfer_id: T2, restore_requested_at: null })]);
    await native.saveAttachment(T2, 'other.pdf', new Uint8Array([7]));
    expect(await services.answerRestoreRequests()).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(completeRestore).not.toHaveBeenCalled();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('does not point the entry anywhere when the upload fails', async () => {
    const { services, native, send, completeRestore } = setup([row()]);
    await native.saveAttachment(T1, 'plan.pdf', new Uint8Array([1]));
    send.mockRejectedValueOnce(new Error('offline'));
    expect(await services.answerRestoreRequests()).toBe(0);
    expect(completeRestore).not.toHaveBeenCalled();
  });
});

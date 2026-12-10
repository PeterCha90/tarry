import { describe, expect, it, vi } from 'vitest';
import type { ChatItem } from '@tarry/client';
import { createBrowserNative } from '../../native/bridge';
import { createServices } from './services';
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

describe('toChatMessages', () => {
  it('maps the ids on a user item to attachments, using known transfer rows', () => {
    const item = { key: 'm1', role: 'user', text: 'hi', status: 'complete', messageId: 'm1', runId: null, toolCalls: [], surfaces: null, surfaceIds: [], attachmentTransferIds: [T1, 'x'] } as unknown as ChatItem;
    const known = { id: T1, name: 'p.pdf', size: 5, mime: 'application/pdf' };
    const [m] = toChatMessages([item], [], 'c', 'u', () => 'now', new Map([[T1, known]]));
    expect(m?.attachments[0]).toEqual(known);
    expect(m?.attachments[1]).toMatchObject({ id: 'x', size: 0 });
  });
});

import type { RelayClient } from '@tarry/relay/client';
import type { FileTransfer } from '@tarry/shared';
import { receiveTransfer, writeReceivedFile } from './fileTransfer';
import { receiving } from './receiving';

/** What happened, in order; `mockDisk.write` decides how the next write ends. */
const mockEvents: string[] = [];
const mockDisk = { write: jest.fn(async () => undefined as void) };
jest.mock('expo-file-system', () => ({
  Paths: { document: '/doc' },
  Directory: class {
    exists = true;
  },
  File: class {
    exists = false;
    uri = 'file:///doc/Tarry/aaaaaaaa-a.png';
    create() {
      mockEvents.push('create');
    }
    async write() {
      await mockDisk.write();
      mockEvents.push('written');
    }
    delete() {
      mockEvents.push('delete');
    }
  },
}));

const transfer = { id: 'aaaaaaaa-1', file_name: 'a.png', size: 3 } as FileTransfer;
const relay = {
  downloadFile: jest.fn(async (_id: string, options: { onProgress(p: { loaded: number; total: number }): void }) => {
    options.onProgress({ loaded: 3, total: 3 });
    return { data: new Uint8Array([1, 2, 3]), fileName: 'a.png' };
  }),
  ackFile: jest.fn(async () => void mockEvents.push('ack')),
};
const receive = (options?: { quiet?: boolean }) => receiveTransfer(relay as unknown as RelayClient, transfer, async () => new Uint8Array(32), options);

beforeEach(() => {
  mockEvents.splice(0);
  jest.clearAllMocks();
});
afterEach(() => jest.restoreAllMocks());

describe('keeping a received file', () => {
  it('acknowledges it only once the copy is on disk', async () => {
    let finish = () => undefined as void;
    mockDisk.write.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    const result = receive();
    await new Promise((r) => setTimeout(r, 0));
    expect(relay.ackFile).not.toHaveBeenCalled();
    finish();
    expect(await result).toMatchObject({ uri: 'file:///doc/Tarry/aaaaaaaa-a.png', size: 3 });
    expect(mockEvents).toEqual(['create', 'written', 'ack']);
  });

  it('removes the partial file and acknowledges nothing when the write fails', async () => {
    mockDisk.write.mockRejectedValueOnce(new Error('disk full'));
    await expect(receive()).rejects.toThrow('disk full');
    expect(mockEvents).toEqual(['create', 'delete']);
    expect(relay.ackFile).not.toHaveBeenCalled();
  });

  it('tells a failed write to whoever keeps a copy', async () => {
    mockDisk.write.mockRejectedValueOnce(new Error('disk full'));
    await expect(writeReceivedFile('aaaaaaaa-1', 'a.png', new Uint8Array(3))).rejects.toThrow('disk full');
    expect(mockEvents).toEqual(['create', 'delete']);
  });

  it.each([
    [true, 0],
    [false, 1],
  ])('with quiet %s shows the progress %i times', async (quiet, times) => {
    const start = jest.spyOn(receiving, 'start');
    const progress = jest.spyOn(receiving, 'progress');
    const end = jest.spyOn(receiving, 'end');
    const notify = jest.spyOn(receiving, 'notify');
    await receive({ quiet });
    expect(start).toHaveBeenCalledTimes(times);
    expect(progress).toHaveBeenCalledTimes(times);
    expect(end).toHaveBeenCalledTimes(times);
    expect(notify).not.toHaveBeenCalled();
  });
});

import { Alert } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import type { ChatAttachment } from '@/data/ports';
import { listReceivedFiles, receiveTransfer, shareReceivedFile } from './fileTransfer';
import { isDocOrImage, useOpenAttachment } from './openAttachment';
import { receiving } from './receiving';

jest.mock('./fileTransfer', () => ({
  listReceivedFiles: jest.fn(() => []),
  receiveTransfer: jest.fn(),
  shareReceivedFile: jest.fn(async () => undefined),
}));
const mockRuntime = {
  relay: {},
  fileKey: {},
  client: { files: { getTransfer: jest.fn(async () => ({ id: 't', expires_at: new Date(Date.now() + 60_000).toISOString() })) } },
};
const mockToast = { show: jest.fn() };
jest.mock('@/ui/Toast', () => ({ useToast: () => mockToast }));
jest.mock('@/data/provider', () => ({
  ...jest.requireActual('@/data/provider'),
  useClientRuntime: () => mockRuntime,
}));

const mockList = listReceivedFiles as jest.Mock;
const mockReceive = receiveTransfer as jest.Mock;
const mockShare = shareReceivedFile as jest.Mock;

const file = (name: string, mimeType: string | null = null): ChatAttachment => ({
  id: 'abcdef12-0000-0000-0000-000000000009',
  name,
  mimeType,
  size: 1000,
  kind: 'file',
  uri: null,
  transfer: 'ready',
});

let alert: jest.SpyInstance;
beforeEach(() => {
  mockList.mockReset().mockReturnValue([]);
  mockReceive.mockReset().mockImplementation(async (_r: unknown, row: { id: string }) => ({ name: 'x', uri: `file:///doc/Tarry/${row.id}` }));
  mockShare.mockClear();
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});
afterEach(() => alert.mockRestore());

/** Presses the button with this text in the last Alert. */
const press = (text: string) => {
  const buttons = alert.mock.calls[alert.mock.calls.length - 1]![2] as { text?: string; onPress?: () => void }[];
  buttons.find((b) => b.text === text)!.onPress!();
};

describe('what the phone fetches', () => {
  it.each([
    ['사진.jpg', null, true],
    ['scan.HEIC', null, true],
    ['견적서.pdf', null, true],
    ['메모.md', null, true],
    ['notes.txt', null, true],
    ['이력서.docx', null, true],
    ['예산.xlsx', null, true],
    ['보고서.hwp', null, true],
    ['발표.pptx', null, true],
    ['noext', 'image/png', true],
    ['Tarry_0.1.3_aarch64.dmg', null, false],
    ['setup.exe', null, false],
    ['backup.zip', 'application/zip', false],
    ['영상.mp4', 'video/mp4', false],
    ['song.mp3', null, false],
    ['noext', null, false],
  ])('%s (%s) -> %s', (name, mime, expected) => {
    expect(isDocOrImage(name, mime)).toBe(expected);
  });
});

describe('opening a chat file', () => {
  it('fetches a document without asking and hands it to the share sheet', async () => {
    const { result } = await renderHook(() => useOpenAttachment());
    await act(async () => result.current!(file('견적서.pdf')));
    expect(alert).not.toHaveBeenCalled();
    expect(mockReceive).toHaveBeenCalledTimes(1);
    expect(mockShare).toHaveBeenCalledWith('file:///doc/Tarry/t');
  });

  it('asks first for any other file; 취소 fetches nothing', async () => {
    const { result } = await renderHook(() => useOpenAttachment());
    let done: Promise<void> | undefined;
    await act(async () => {
      done = result.current!(file('backup.zip'));
    });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]![0]).toBe('이 휴대폰에서는 열기 어려운 파일이에요');
    await act(async () => {
      press('취소');
      await done;
    });
    expect(mockReceive).not.toHaveBeenCalled();
    expect(mockShare).not.toHaveBeenCalled();
  });

  it('휴대폰에 받기 fetches it after all', async () => {
    const { result } = await renderHook(() => useOpenAttachment());
    let done: Promise<void> | undefined;
    await act(async () => {
      done = result.current!(file('backup.zip'));
    });
    await act(async () => {
      press('휴대폰에 받기');
      await done;
    });
    expect(mockReceive).toHaveBeenCalledTimes(1);
    expect(mockShare).toHaveBeenCalledWith('file:///doc/Tarry/t');
  });

  it('does not ask for a file already on this phone', async () => {
    mockList.mockReturnValue([{ name: 'backup.zip', uri: 'file:///doc/Tarry/abcdef12-backup.zip', size: 1000 }]);
    const { result } = await renderHook(() => useOpenAttachment());
    await act(async () => result.current!(file('backup.zip')));
    expect(alert).not.toHaveBeenCalled();
    expect(mockReceive).not.toHaveBeenCalled();
    expect(mockShare).toHaveBeenCalledWith('file:///doc/Tarry/abcdef12-backup.zip');
  });

  it('tells a failed download at the top, where its progress was', async () => {
    mockReceive.mockRejectedValue(new Error('undecryptable'));
    const { result } = await renderHook(() => useOpenAttachment());
    await act(async () => result.current!(file('견적서.pdf')));
    expect(receiving.getNotice()).toMatchObject({ kind: 'failed', undecryptable: true });
    expect(mockShare).not.toHaveBeenCalled();
  });
});

describe('a kept file', () => {
  const getTransfer = mockRuntime.client.files.getTransfer as jest.Mock;
  beforeEach(() => {
    mockToast.show.mockClear();
    getTransfer.mockResolvedValueOnce({ id: 't', expires_at: '9999-12-31T00:00:00.000Z' });
  });

  it('is downloaded when asked for', async () => {
    const { result } = await renderHook(() => useOpenAttachment());
    await act(async () => result.current!(file('견적서.pdf')));
    expect(mockReceive).toHaveBeenCalledTimes(1);
    expect(mockShare).toHaveBeenCalledWith('file:///doc/Tarry/t');
  });

  it('says it was not found when this phone has no copy and the server answers 410', async () => {
    mockReceive.mockRejectedValue(Object.assign(new Error('gone'), { status: 410 }));
    const { result } = await renderHook(() => useOpenAttachment());
    await act(async () => result.current!(file('견적서.pdf')));
    expect(mockToast.show).toHaveBeenCalledWith({ message: '서버에서 파일을 찾지 못했어요', tone: 'warning' });
    expect(mockShare).not.toHaveBeenCalled();
  });
});

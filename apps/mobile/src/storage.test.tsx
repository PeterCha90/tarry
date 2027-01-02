import { Alert } from 'react-native';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import ArchiveTab from '@/app/(tabs)/archive';
import { useConversations } from '@/data/hooks';
import { StorageView } from '@/features/storage/StorageView';
import { MEMO_FILES_ID } from '@/features/storage/storageTree';
import * as Sharing from 'expo-sharing';
import { renderScreen, webViewMock } from '@/test/utils';
import type { MutableStore } from '@/data/store';
import type { StorageState, TarryPorts } from '@/data/ports';

const mockOpen = jest.fn();
// where a file is on this phone; null is a phone that cannot fetch files (sample data), so nothing previews
const mockLocate: { fn: jest.Mock | null } = { fn: null };
jest.mock('@/native/openAttachment', () => ({
  ...jest.requireActual('@/native/openAttachment'),
  useOpenAttachment: () => mockOpen,
  useAttachmentFile: () => mockLocate.fn,
}));
const mockReadFile = jest.fn();
jest.mock('@/native/fileTransfer', () => ({
  ...jest.requireActual('@/native/fileTransfer'),
  readLocalFile: (...a: unknown[]) => mockReadFile(...a),
}));
const mockPickImage = jest.fn();
jest.mock('@/native/filePicker', () => ({
  ...jest.requireActual('@/native/filePicker'),
  pickImage: (...a: unknown[]) => mockPickImage(...a),
}));

beforeEach(() => {
  mockOpen.mockClear();
  (Sharing.shareAsync as jest.Mock).mockClear();
  mockLocate.fn = null;
  mockReadFile.mockReset();
  mockPickImage.mockReset();
});

const snap = (ports: TarryPorts) => ports.storage.state.getSnapshot();
const folderNamed = (ports: TarryPorts, name: string) => snap(ports).folders.find((f) => f.name === name)!;
const fileNamed = (ports: TarryPorts, name: string) => snap(ports).files.find((f) => f.file_name === name)!;
const notesIdOf = (ports: TarryPorts) => ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!.id;
const updateStorage = (ports: TarryPorts, fn: (v: StorageState) => StorageState) => act(async () => (ports.storage.state as MutableStore<StorageState>).update(fn));

/** The drawer on its own: the 보관함 tab no longer shows it. */
function Drawer() {
  const notesId = useConversations().conversations.find((c) => c.kind === 'notes')?.id;
  return notesId ? <StorageView conversationId={notesId} /> : null;
}

async function openStorage(prepare?: (ports: TarryPorts) => void, options: Parameters<typeof renderScreen>[1] = {}) {
  const view = await renderScreen(<Drawer />, options, prepare);
  await screen.findByTestId('storage-view');
  return view;
}

/** Presses the button with this text in the last Alert. */
function pressAlertButton(spy: jest.SpyInstance, text: string) {
  const buttons = spy.mock.calls[spy.mock.calls.length - 1]![2] as { text?: string; onPress?: () => void }[];
  return act(async () => buttons.find((b) => b.text === text)!.onPress!());
}

/** Presses the destructive button of the last confirm dialog. */
function confirmDestructive(spy: jest.SpyInstance) {
  const buttons = spy.mock.calls[spy.mock.calls.length - 1]![2] as { style?: string; onPress?: () => void }[];
  return act(async () => buttons.find((b) => b.style === 'destructive')!.onPress!());
}

describe('storage view: browsing', () => {
  it('a row gives the name its room: the pressable sits in a wrapper that takes the rest of the line', async () => {
    const { ports } = await openStorage();
    const row = screen.getByTestId(`storage-file-${fileNamed(ports, 'IMG_0412.jpg').id}`);
    expect(within(row).getByText('IMG_0412.jpg')).toBeTruthy();
    // the pressable styles only its inner view, so without a growing wrapper it shrank to the thumbnail and the
    // name and the size line were squeezed to nothing on a real screen
    const flat = (style: unknown): Record<string, unknown> => Object.assign({}, ...[style].flat(Infinity as 1).filter(Boolean));
    expect(flat((row.parent as { props: { style?: unknown } }).props.style).flex).toBe(1);
  });

  it('lists the top level: folders by name, then files, plus the built-in memo folder', async () => {
    const { ports } = await openStorage();
    expect(screen.getByTestId(`storage-folder-${folderNamed(ports, '문서').id}`)).toBeTruthy();
    expect(screen.getByTestId(`storage-folder-${folderNamed(ports, '여행').id}`)).toBeTruthy();
    expect(screen.getByTestId(`storage-file-${fileNamed(ports, 'IMG_0412.jpg').id}`)).toBeTruthy();
    expect(screen.getByTestId('storage-memo-folder')).toBeTruthy();
    // files of folders are not at the top level
    expect(screen.queryByTestId(`storage-file-${fileNamed(ports, '이력서.docx').id}`)).toBeNull();
    // subfolders come before files, folders sorted by name
    const order = screen.getByTestId('storage-list').props.data.map((r: { type: string; folder?: { name: string } }) => r.folder?.name ?? r.type);
    expect(order).toEqual(['memoFolder', '문서', '여행', 'file', 'file']);
  });

  it('enters a folder, shows its path and goes back up through the chevron and the path', async () => {
    const { ports } = await openStorage();
    const docs = folderNamed(ports, '문서');
    const receipts = folderNamed(ports, '영수증');
    await fireEvent.press(screen.getByTestId(`storage-folder-${docs.id}`));
    expect(screen.getByTestId(`storage-file-${fileNamed(ports, '이력서.docx').id}`)).toBeTruthy();
    expect(screen.queryByTestId('storage-memo-folder')).toBeNull();
    expect(screen.getByTestId('storage-up')).toBeTruthy();

    await fireEvent.press(screen.getByTestId(`storage-folder-${receipts.id}`));
    expect(screen.getByTestId(`storage-file-${fileNamed(ports, '12월 영수증.pdf').id}`)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('storage-up'));
    expect(screen.getByTestId(`storage-folder-${receipts.id}`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('storage-path-root'));
    expect(screen.getByTestId('storage-memo-folder')).toBeTruthy();
    expect(screen.queryByTestId('storage-up')).toBeNull();
  });

  it('the hardware back button leaves a folder first', async () => {
    const handlers: (() => boolean)[] = [];
    const add = jest.spyOn(require('react-native').BackHandler, 'addEventListener').mockImplementation(((_n: string, h: () => boolean) => {
      handlers.push(h);
      return { remove: () => handlers.splice(handlers.indexOf(h), 1) };
    }) as never);
    const { ports } = await openStorage();
    expect(handlers).toHaveLength(0);
    await fireEvent.press(screen.getByTestId(`storage-folder-${folderNamed(ports, '여행').id}`));
    expect(handlers).toHaveLength(1);
    await act(async () => void handlers[0]!());
    expect(screen.queryByTestId('storage-up')).toBeNull();
    expect(handlers).toHaveLength(0);
    add.mockRestore();
  });

  it('shows the empty states', async () => {
    const { ports } = await openStorage(undefined, { seed: false });
    expect(await screen.findByText('아직 저장한 파일이 없어요')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('storage-add'));
    await fireEvent.press(screen.getByTestId('storage-add-folder'));
    await fireEvent.changeText(await screen.findByTestId('storage-name-input'), '빈 폴더');
    await fireEvent.press(screen.getByTestId('storage-name-submit'));
    await waitFor(() => expect(snap(ports).folders).toHaveLength(1));
    await fireEvent.press(screen.getByTestId(`storage-folder-${snap(ports).folders[0]!.id}`));
    expect(await screen.findByText('비어 있는 폴더예요')).toBeTruthy();
  });
});

describe('storage view: help', () => {
  it('opens the explanation from the ? button', async () => {
    await openStorage();
    const help = screen.getByTestId('storage-help');
    expect(help.props.accessibilityLabel).toBe('저장소 안내');
    await fireEvent.press(help);
    expect(await screen.findByText('저장소는 이렇게 동작해요')).toBeTruthy();
    expect(screen.getByText('올린 파일은 서버에 48시간만 머물러요. 그동안은 어느 기기에서든 바로 받을 수 있어요.')).toBeTruthy();
    expect(screen.getByText('48시간이 지난 파일을 열면 사본이 있는 기기가 다시 올려 줘요.')).toBeTruthy();
    expect(screen.queryByText(/Core PC|1GB/)).toBeNull();
  });

  it('breaks Korean lines between words, not inside one', async () => {
    await openStorage();
    await fireEvent.press(screen.getByTestId('storage-help'));
    const line = await screen.findByText('48시간이 지난 파일을 열면 사본이 있는 기기가 다시 올려 줘요.');
    expect(line.props.lineBreakStrategyIOS).toBe('hangul-word');
  });
});

describe('storage view: adding', () => {
  it('creates a folder inside the current folder and shows a rejected name', async () => {
    const { ports } = await openStorage();
    const docs = folderNamed(ports, '문서');
    await fireEvent.press(screen.getByTestId(`storage-folder-${docs.id}`));
    await fireEvent.press(screen.getByTestId('storage-add'));
    await fireEvent.press(screen.getByTestId('storage-add-folder'));

    await fireEvent.changeText(await screen.findByTestId('storage-name-input'), '영수증');
    await fireEvent.press(screen.getByTestId('storage-name-submit'));
    expect(await screen.findByText('같은 이름의 폴더가 이미 있어요')).toBeTruthy();

    await fireEvent.changeText(screen.getByTestId('storage-name-input'), '계약서');
    await fireEvent.press(screen.getByTestId('storage-name-submit'));
    await waitFor(() => expect(snap(ports).folders.find((f) => f.name === '계약서')?.parent_id).toBe(docs.id));
    expect(await screen.findByText('계약서')).toBeTruthy();
  });

  it('disables 새 폴더 at depth 3 and explains why', async () => {
    const { ports } = await openStorage();
    await fireEvent.press(screen.getByTestId(`storage-folder-${folderNamed(ports, '문서').id}`));
    await fireEvent.press(screen.getByTestId(`storage-folder-${folderNamed(ports, '영수증').id}`));
    await fireEvent.press(screen.getByTestId(`storage-folder-${folderNamed(ports, '2026').id}`));
    await fireEvent.press(screen.getByTestId('storage-add'));
    const row = screen.getByTestId('storage-add-folder');
    expect(row.props.accessibilityState).toEqual({ disabled: true });
    expect(screen.getByText('폴더는 3단계까지 만들 수 있어요')).toBeTruthy();
    await fireEvent.press(row);
    expect(screen.queryByTestId('storage-name-input')).toBeNull();
    // the other choices are still there
    expect(screen.getByTestId('storage-add-photo')).toBeTruthy();
  });

  it('uploads into the current folder with a pending row, then lists the file', async () => {
    const { ports } = await openStorage((p) => {
      const upload = p.storage.upload;
      p.storage.upload = jest.fn(upload);
    });
    const travel = folderNamed(ports, '여행');
    await fireEvent.press(await screen.findByTestId(`storage-folder-${travel.id}`));
    mockPickImage.mockResolvedValue({ ok: true, value: { name: 'new.jpg', uri: 'file:///new.jpg', mimeType: 'image/jpeg', size: 1234, kind: 'image' } });
    await fireEvent.press(screen.getByTestId('storage-add'));
    await fireEvent.press(screen.getByTestId('storage-add-photo'));

    await waitFor(() => expect(ports.storage.upload).toHaveBeenCalledTimes(1));
    expect(ports.storage.upload).toHaveBeenCalledWith(expect.objectContaining({ name: 'new.jpg' }), travel.id, { signal: expect.any(AbortSignal) });
    await waitFor(() => expect(snap(ports).files.some((f) => f.file_name === 'new.jpg' && f.folder_id === travel.id)).toBe(true));
    expect(await screen.findByTestId(`storage-file-${fileNamed(ports, 'new.jpg').id}`)).toBeTruthy();
    expect(screen.queryByTestId('storage-pending')).toBeNull();
  });

  it('shows a pending row while uploading and a danger toast when it fails', async () => {
    let release: (v: { ok: false; error: string }) => void = () => undefined;
    await openStorage((p) => {
      p.storage.upload = jest.fn(() => new Promise((r) => (release = r as typeof release)));
    });
    mockPickImage.mockResolvedValue({ ok: true, value: { name: 'slow.jpg', uri: 'file:///slow.jpg', mimeType: 'image/jpeg', size: 10, kind: 'image' } });
    await fireEvent.press(screen.getByTestId('storage-add'));
    await fireEvent.press(screen.getByTestId('storage-add-photo'));
    expect(await screen.findByTestId('storage-pending')).toBeTruthy();
    expect(screen.getByText('slow.jpg')).toBeTruthy();

    await act(async () => release({ ok: false, error: '올리지 못했어요' }));
    await waitFor(() => expect(screen.queryByTestId('storage-pending')).toBeNull());
    expect(await screen.findByText('올리지 못했어요')).toBeTruthy();
  });
});

describe('storage view: cancelling an upload', () => {
  it('the x aborts the upload, drops the pending row at once and shows no toast; nothing is filed', async () => {
    let signal: AbortSignal | undefined;
    let release: (v: { ok: false; error: string }) => void = () => undefined;
    const { ports } = await openStorage((p) => {
      p.storage.upload = jest.fn((_file, _folder, opts) => {
        signal = opts?.signal;
        return new Promise((r) => (release = r as typeof release));
      });
    });
    const before = snap(ports).files.length;
    mockPickImage.mockResolvedValue({ ok: true, value: { name: 'slow.jpg', uri: 'file:///slow.jpg', mimeType: 'image/jpeg', size: 10, kind: 'image' } });
    await fireEvent.press(screen.getByTestId('storage-add'));
    await fireEvent.press(screen.getByTestId('storage-add-photo'));
    expect(await screen.findByTestId('storage-pending')).toBeTruthy();
    expect(signal?.aborted).toBe(false);

    const x = screen.getByLabelText('slow.jpg 업로드 취소');
    await fireEvent.press(x);
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByTestId('storage-pending')).toBeNull();

    // the port then fails (a real one rejects on abort): still no toast
    await act(async () => release({ ok: false, error: 'aborted' }));
    expect(screen.queryByText('aborted')).toBeNull();
    expect(screen.queryByTestId('storage-pending')).toBeNull();
    expect(snap(ports).files).toHaveLength(before);
  });

  it('the mock port files nothing when its upload is aborted', async () => {
    const { ports } = await renderScreen(<ArchiveTab />, { latencyMs: 5 });
    const before = snap(ports).files.length;
    const c = new AbortController();
    const res = ports.storage.upload({ name: 'x.jpg', uri: 'file:///x.jpg', mimeType: 'image/jpeg', size: 1, kind: 'image' }, null, { signal: c.signal });
    c.abort();
    expect((await res).ok).toBe(false);
    expect(snap(ports).files).toHaveLength(before);
  });
});

describe('storage view: file actions', () => {
  it('opens a file by tapping it and from the menu', async () => {
    mockLocate.fn = jest.fn(async (a: { name: string }) => `file:///doc/Tarry/abcd1234-${a.name}`);
    const { ports } = await openStorage();
    const file = fileNamed(ports, 'IMG_0412.jpg');
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}`));
    expect(mockLocate.fn).toHaveBeenCalledWith(expect.objectContaining({ id: file.transfer_id, name: 'IMG_0412.jpg', kind: 'image' }), expect.anything());
    await fireEvent.press(await screen.findByTestId('image-viewer-close'));

    // from the menu the file waits for the menu to leave: iOS shows nothing over a sheet that is still closing
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}-menu`));
    await fireEvent.press(screen.getByTestId('storage-file-open'));
    expect(mockLocate.fn).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mockLocate.fn).toHaveBeenCalledTimes(2));
    expect(mockLocate.fn).toHaveBeenLastCalledWith(expect.objectContaining({ id: file.transfer_id }), expect.anything());
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('shows a PDF and a picture in place, and hands the file on from there', async () => {
    mockLocate.fn = jest.fn(async (a: { name: string }) => `file:///doc/Tarry/abcd1234-${a.name}`);
    const { ports } = await openStorage();
    const pdf = fileNamed(ports, '여행 일정.pdf');
    await fireEvent.press(screen.getByTestId(`storage-file-${pdf.id}`));
    expect(await screen.findByTestId('file-preview-pdf')).toBeTruthy();
    expect(mockLocate.fn).toHaveBeenCalledWith(expect.objectContaining({ id: pdf.transfer_id }), expect.anything());
    expect(webViewMock.props).toMatchObject({ source: { uri: 'file:///doc/Tarry/abcd1234-여행 일정.pdf' }, javaScriptEnabled: false });
    expect(within(screen.getByTestId('file-preview')).getByText('여행 일정.pdf')).toBeTruthy();
    expect(mockOpen).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('file-preview-share'));
    expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///doc/Tarry/abcd1234-여행 일정.pdf');
    await fireEvent.press(screen.getByTestId('file-preview-close'));
    await waitFor(() => expect(screen.queryByTestId('file-preview')).toBeNull());

    // a picture uses the chat's viewer
    const picture = fileNamed(ports, 'IMG_0412.jpg');
    await fireEvent.press(screen.getByTestId(`storage-file-${picture.id}`));
    expect(await screen.findByTestId('image-viewer-close')).toBeTruthy();
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('shows the words of a text file, and says so when it cannot be read', async () => {
    mockLocate.fn = jest.fn(async () => 'file:///doc/Tarry/abcd1234-memo.txt');
    const { ports } = await openStorage();
    const file = fileNamed(ports, '여행 일정.pdf');
    await act(async () => void (await ports.storage.renameFile(file.id, '장보기.txt')));
    mockReadFile.mockResolvedValueOnce(new TextEncoder().encode('두부 한 모\n대파'));
    await fireEvent.press(await screen.findByTestId(`storage-file-${file.id}`));
    expect(await within(await screen.findByTestId('file-preview-text')).findByText('두부 한 모\n대파')).toBeTruthy();
    expect(mockReadFile).toHaveBeenCalledWith('file:///doc/Tarry/abcd1234-memo.txt');
    await fireEvent.press(screen.getByTestId('file-preview-close'));
    await waitFor(() => expect(screen.queryByTestId('file-preview')).toBeNull());

    mockReadFile.mockRejectedValueOnce(new Error('gone'));
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}`));
    expect(await screen.findByTestId('file-preview-error')).toBeTruthy();
  });

  it('fetches a three day old file at once, with no restore request', async () => {
    mockLocate.fn = jest.fn(async (a: { name: string }) => `file:///doc/Tarry/abcd1234-${a.name}`);
    const { ports } = await openStorage();
    const file = fileNamed(ports, '여행 일정.pdf');
    await updateStorage(ports, (v) => ({ ...v, files: v.files.map((f) => (f.id === file.id ? { ...f, created_at: new Date(Date.now() - 3 * 86_400_000).toISOString() } : f)) }));
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}`));
    expect(await screen.findByTestId('file-preview')).toBeTruthy();
    expect(mockLocate.fn).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Core PC/)).toBeNull();
  });

  it('asks the other devices for an expired file once, then opens it when the row gets a new transfer', async () => {
    // the phone reads where files are when the screen renders, so this is set first: the old transfer is gone, the new one is there
    mockLocate.fn = jest.fn(async (a: { id: string; name: string }, opts?: { onExpired?: () => void }) => {
      if (a.id !== 'new-transfer-id') {
        opts?.onExpired?.();
        return null;
      }
      return `file:///doc/Tarry/abcd1234-${a.name}`;
    });
    let requestRestore!: jest.SpyInstance;
    const { ports } = await openStorage((p) => {
      requestRestore = jest.spyOn(p.storage, 'requestRestore');
    });
    const file = fileNamed(ports, '여행 일정.pdf');
    const row = `storage-file-${file.id}`;
    await fireEvent.press(screen.getByTestId(row));
    expect(await screen.findByText('다른 기기에서 파일을 가져오고 있어요')).toBeTruthy();
    await waitFor(() => expect(requestRestore).toHaveBeenCalledWith(file.id));
    // a second tap while waiting does not ask again
    await fireEvent.press(screen.getByTestId(row));
    expect(requestRestore).toHaveBeenCalledTimes(1);
    expect(mockLocate.fn).toHaveBeenCalledTimes(1);

    // a device that has it answers: the row points at a new transfer
    await act(async () => {
      const s = ports.storage.state;
      (s as unknown as { update: (fn: (v: ReturnType<typeof s.getSnapshot>) => ReturnType<typeof s.getSnapshot>) => void }).update((v) => ({ ...v, files: v.files.map((f) => (f.id === file.id ? { ...f, transfer_id: 'new-transfer-id' } : f)) }));
    });
    await waitFor(() => expect(mockLocate.fn).toHaveBeenCalledTimes(2));
    expect(mockLocate.fn).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'new-transfer-id' }), expect.anything());
    expect(await screen.findByTestId('file-preview')).toBeTruthy();
  });

  it('shows the error when the restore request fails', async () => {
    mockLocate.fn = jest.fn(async (_a: unknown, opts?: { onExpired?: () => void }) => {
      opts?.onExpired?.();
      return null;
    });
    const { ports } = await openStorage((p) => {
      jest.spyOn(p.storage, 'requestRestore').mockResolvedValue({ ok: false, error: '요청에 실패했어요' });
    });
    const file = fileNamed(ports, '여행 일정.pdf');
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}`));
    expect(await screen.findByText('요청에 실패했어요')).toBeTruthy();
    expect(screen.queryByText('다른 기기에서 파일을 가져오고 있어요')).toBeNull();
  });

  it('says where to open Tarry when no device answers in 20 s', async () => {
    mockLocate.fn = jest.fn(async (_a: unknown, opts?: { onExpired?: () => void }) => {
      opts?.onExpired?.();
      return null;
    });
    const { ports } = await openStorage();
    jest.useFakeTimers();
    try {
      await fireEvent.press(screen.getByTestId(`storage-file-${fileNamed(ports, '여행 일정.pdf').id}`));
      await act(async () => void (await jest.advanceTimersByTimeAsync(20_000)));
      expect(screen.getByText('파일이 있는 기기에서 태리를 열면 가져와요')).toBeTruthy();
      expect(screen.queryByTestId('file-preview')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks before fetching a file it cannot show, and opens nothing for a file that is not available', async () => {
    mockLocate.fn = jest.fn(async () => null);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await openStorage();
    // not available (expired, no key): the reason was already told, nothing opens
    const pdf = fileNamed(ports, '여행 일정.pdf');
    await fireEvent.press(screen.getByTestId(`storage-file-${pdf.id}`));
    await waitFor(() => expect(mockLocate.fn).toHaveBeenCalled());
    expect(screen.queryByTestId('file-preview')).toBeNull();
    expect(screen.queryByText('PC 버전에서 확인해 주세요')).toBeNull();

    // a file the phone cannot show is not fetched unless the user asks for it on this phone
    const docs = folderNamed(ports, '문서');
    await fireEvent.press(screen.getByTestId(`storage-folder-${docs.id}`));
    const doc = fileNamed(ports, '이력서.docx');
    await fireEvent.press(await screen.findByTestId(`storage-file-${doc.id}`));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0]![0]).toBe('이 휴대폰에서는 열기 어려운 파일이에요');
    await pressAlertButton(alert, '취소');
    expect(mockLocate.fn).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('file-preview')).toBeNull();
    expect(mockOpen).not.toHaveBeenCalled();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it('휴대폰에 받기 fetches the file and hands it to the share sheet, with no preview', async () => {
    mockLocate.fn = jest.fn(async (a: { name: string }) => `file:///doc/Tarry/abcd1234-${a.name}`);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await openStorage();
    const docs = folderNamed(ports, '문서');
    await fireEvent.press(screen.getByTestId(`storage-folder-${docs.id}`));
    const doc = fileNamed(ports, '이력서.docx');
    await fireEvent.press(await screen.findByTestId(`storage-file-${doc.id}`));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    await pressAlertButton(alert, '휴대폰에 받기');
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///doc/Tarry/abcd1234-이력서.docx'));
    expect(mockLocate.fn).toHaveBeenCalledWith(expect.objectContaining({ name: '이력서.docx' }), expect.anything());
    expect(screen.queryByTestId('file-preview')).toBeNull();
    alert.mockRestore();
  });

  it('says the same from the menu, and on a phone that cannot fetch files', async () => {
    const { ports } = await openStorage();
    const docs = folderNamed(ports, '문서');
    await fireEvent.press(screen.getByTestId(`storage-folder-${docs.id}`));
    const doc = fileNamed(ports, '이력서.docx');
    await fireEvent.press(await screen.findByTestId(`storage-file-${doc.id}-menu`));
    await fireEvent.press(screen.getByTestId('storage-file-open'));
    expect(await screen.findByText('PC 버전에서 확인해 주세요')).toBeTruthy();
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('opens the menu with a long press and moves a file into a folder, then back to the top', async () => {
    const { ports } = await openStorage();
    const file = fileNamed(ports, 'IMG_0412.jpg');
    const receipts = folderNamed(ports, '영수증');
    await fireEvent(screen.getByTestId(`storage-file-${file.id}`), 'longPress');
    await fireEvent.press(await screen.findByTestId('storage-file-move'));
    // the tree is indented by depth and offers the top, never the built-in folder
    expect(await screen.findByTestId('storage-move-root')).toBeTruthy();
    expect(screen.queryByTestId(`storage-move-${MEMO_FILES_ID}`)).toBeNull();
    await fireEvent.press(screen.getByTestId(`storage-move-${receipts.id}`));
    await waitFor(() => expect(fileNamed(ports, 'IMG_0412.jpg').folder_id).toBe(receipts.id));
    expect(screen.queryByTestId(`storage-file-${file.id}`)).toBeNull();

    await fireEvent.press(screen.getByTestId(`storage-folder-${folderNamed(ports, '문서').id}`));
    await fireEvent.press(screen.getByTestId(`storage-folder-${receipts.id}`));
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}-menu`));
    await fireEvent.press(await screen.findByTestId('storage-file-move'));
    await fireEvent.press(await screen.findByTestId('storage-move-root'));
    await waitFor(() => expect(fileNamed(ports, 'IMG_0412.jpg').folder_id).toBeNull());
  });

  it('renames a file', async () => {
    const { ports } = await openStorage();
    const file = fileNamed(ports, 'IMG_0412.jpg');
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}-menu`));
    await fireEvent.press(screen.getByTestId('storage-file-rename'));
    expect((await screen.findByTestId('storage-name-input')).props.value).toBe('IMG_0412.jpg');
    await fireEvent.changeText(screen.getByTestId('storage-name-input'), '고양이.jpg');
    await fireEvent.press(screen.getByTestId('storage-name-submit'));
    await waitFor(() => expect(snap(ports).files.find((f) => f.id === file.id)?.file_name).toBe('고양이.jpg'));
    expect(await screen.findByText('고양이.jpg')).toBeTruthy();
  });

  it('asks before deleting a file', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await openStorage();
    const file = fileNamed(ports, 'IMG_0412.jpg');
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}-menu`));
    await fireEvent.press(screen.getByTestId('storage-file-delete'));
    expect(alert).toHaveBeenCalledWith('저장소에서 삭제할까요?', '이미 기기에 내려받은 사본은 그대로 남아요.', expect.any(Array));
    expect(snap(ports).files.some((f) => f.id === file.id)).toBe(true);
    await confirmDestructive(alert);
    await waitFor(() => expect(snap(ports).files.some((f) => f.id === file.id)).toBe(false));
    expect(screen.queryByTestId(`storage-file-${file.id}`)).toBeNull();
    alert.mockRestore();
  });
});

describe('storage view: folder actions', () => {
  it('renames a folder from its menu', async () => {
    const { ports } = await openStorage();
    const travel = folderNamed(ports, '여행');
    await fireEvent(screen.getByTestId(`storage-folder-${travel.id}`), 'longPress');
    await fireEvent.press(await screen.findByTestId('storage-folder-rename'));
    await fireEvent.changeText(await screen.findByTestId('storage-name-input'), '제주 여행');
    await fireEvent.press(screen.getByTestId('storage-name-submit'));
    await waitFor(() => expect(snap(ports).folders.find((f) => f.id === travel.id)?.name).toBe('제주 여행'));
  });

  it('deletes a folder with its subfolders after a confirm; files go to the top', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await openStorage();
    const docs = folderNamed(ports, '문서');
    const receiptFile = fileNamed(ports, '12월 영수증.pdf');
    await fireEvent.press(screen.getByTestId(`storage-folder-${docs.id}-menu`));
    await fireEvent.press(screen.getByTestId('storage-folder-delete'));
    expect(alert).toHaveBeenCalledWith('"문서" 폴더를 삭제할까요?', '폴더와 하위 폴더가 삭제되고, 안의 파일은 저장소 맨 위로 옮겨져요.', expect.any(Array));
    await confirmDestructive(alert);
    await waitFor(() => expect(snap(ports).folders.map((f) => f.name)).toEqual(['여행']));
    expect(snap(ports).files.find((f) => f.id === receiptFile.id)?.folder_id).toBeNull();
    expect(await screen.findByTestId(`storage-file-${receiptFile.id}`)).toBeTruthy();
    alert.mockRestore();
  });
});

describe('storage view: selecting', () => {
  const countText = () => [screen.getByTestId('storage-select-count').props.children].flat().join('');
  const topFiles = (ports: TarryPorts) => snap(ports).files.filter((f) => f.folder_id === null);

  it('enters from 선택, toggles rows by tapping, and opens or enters nothing', async () => {
    mockLocate.fn = jest.fn(async () => null);
    const { ports } = await openStorage();
    const file = topFiles(ports)[0]!;
    const folder = folderNamed(ports, '여행');
    await fireEvent.press(screen.getByTestId('storage-select'));
    expect(screen.getByTestId('storage-select-cancel')).toBeTruthy();
    expect(screen.queryByTestId('storage-help')).toBeNull();
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}`));
    await fireEvent.press(screen.getByTestId(`storage-folder-${folder.id}`));
    expect(countText()).toBe('2개 선택됨');
    expect(screen.getByTestId(`storage-file-${file.id}`).props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    expect(mockLocate.fn).not.toHaveBeenCalled();
    expect(screen.queryByTestId('storage-up')).toBeNull();
    expect(screen.queryByTestId(`storage-file-${file.id}-menu`)).toBeNull();
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}`));
    expect(countText()).toBe('1개 선택됨');
  });

  it('선택 all picks every selectable row (not the built-in folder) and then clears them', async () => {
    const { ports } = await openStorage();
    await fireEvent.press(screen.getByTestId('storage-select'));
    await fireEvent.press(screen.getByTestId('storage-select-all'));
    const expected = snap(ports).folders.filter((f) => f.parent_id === null).length + topFiles(ports).length;
    expect(countText()).toBe(`${expected}개 선택됨`);
    expect(within(screen.getByTestId('storage-select-all')).getByText('선택 해제')).toBeTruthy();
    expect(screen.getByTestId('storage-memo-folder').props.accessibilityState).toEqual(expect.objectContaining({ selected: false, disabled: true }));
    await fireEvent.press(screen.getByTestId('storage-select-all'));
    expect(countText()).toBe('0개 선택됨');
    expect(within(screen.getByTestId('storage-select-all')).getByText('전체 선택')).toBeTruthy();
    expect(screen.getByTestId('storage-select-delete').props.accessibilityState).toEqual({ disabled: true });
  });

  it('deletes the selected file and folder after one confirm, then leaves selecting', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await openStorage();
    const files = topFiles(ports);
    const file = files[0]!;
    const folder = folderNamed(ports, '여행');
    await fireEvent.press(screen.getByTestId('storage-select'));
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}`));
    await fireEvent.press(screen.getByTestId(`storage-folder-${folder.id}`));
    await fireEvent.press(screen.getByTestId('storage-select-delete'));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]![0]).toBe('2개 항목을 삭제할까요?');
    expect(alert.mock.calls[0]![1]).toContain('파일은 저장소에서 삭제돼요.');
    expect(alert.mock.calls[0]![1]).toContain('폴더는 하위 폴더와 함께');
    expect(snap(ports).files.some((f) => f.id === file.id)).toBe(true);
    await confirmDestructive(alert);
    await waitFor(() => expect(snap(ports).files.some((f) => f.id === file.id)).toBe(false));
    expect(snap(ports).folders.some((f) => f.id === folder.id)).toBe(false);
    expect(snap(ports).folders.some((f) => f.name === '문서')).toBe(true);
    expect(await screen.findByText('2개 삭제됨')).toBeTruthy();
    expect(screen.queryByTestId('storage-select-cancel')).toBeNull();
    expect(screen.queryByTestId(`storage-file-${file.id}`)).toBeNull();
    for (const other of files.slice(1)) expect(screen.getByTestId(`storage-file-${other.id}`)).toBeTruthy();
    alert.mockRestore();
  });

  it('취소 leaves selecting and deletes nothing', async () => {
    const { ports } = await openStorage();
    const before = snap(ports);
    await fireEvent.press(screen.getByTestId('storage-select'));
    await fireEvent.press(screen.getByTestId('storage-select-all'));
    await fireEvent.press(screen.getByTestId('storage-select-cancel'));
    expect(screen.queryByTestId('storage-select-cancel')).toBeNull();
    expect(screen.getByTestId('storage-select')).toBeTruthy();
    expect(snap(ports).files).toEqual(before.files);
    expect(snap(ports).folders).toEqual(before.folders);
    await fireEvent.press(screen.getByTestId('storage-select'));
    expect(countText()).toBe('0개 선택됨');
  });

  it('says so when one delete fails and the others worked', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await openStorage();
    const file = topFiles(ports)[0]!;
    const folder = folderNamed(ports, '여행');
    const real = ports.storage.deleteFolder;
    ports.storage.deleteFolder = jest.fn(async () => ({ ok: false as const, error: '지우지 못했어요' }));
    await fireEvent.press(screen.getByTestId('storage-select'));
    await fireEvent.press(screen.getByTestId(`storage-file-${file.id}`));
    await fireEvent.press(screen.getByTestId(`storage-folder-${folder.id}`));
    await fireEvent.press(screen.getByTestId('storage-select-delete'));
    await confirmDestructive(alert);
    expect(await screen.findByText('1개 삭제됨, 1개는 삭제하지 못했어요')).toBeTruthy();
    expect(snap(ports).files.some((f) => f.id === file.id)).toBe(false);
    expect(snap(ports).folders.some((f) => f.id === folder.id)).toBe(true);
    ports.storage.deleteFolder = real;
    alert.mockRestore();
  });
});

describe('built-in folder 메모에 올린 파일', () => {
  const memoAtts = (ports: TarryPorts) => ports.chat.messages(notesIdOf(ports)).getSnapshot().flatMap((m) => m.attachments);

  it('deleting a memo file asks first, then takes it out of its note as well', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await openStorage();
    ports.chat.deleteAttachment = jest.fn(ports.chat.deleteAttachment);
    const before = memoAtts(ports);
    const att = before[0]!;
    await fireEvent.press(screen.getByTestId('storage-memo-folder'));
    await fireEvent.press(screen.getByTestId(`storage-memo-file-${att.id}-menu`));
    await fireEvent.press(await screen.findByTestId('storage-memo-delete'));
    expect(alert).toHaveBeenCalledWith('파일을 삭제할까요?', '메모에서도 함께 지워지고, 다시 받을 수 없어요.', expect.any(Array));
    // nothing is deleted until the confirm
    expect(ports.chat.deleteAttachment).not.toHaveBeenCalled();
    await confirmDestructive(alert);
    await waitFor(() => expect(ports.chat.deleteAttachment).toHaveBeenCalledWith(expect.any(String), att.id));
    await waitFor(() => expect(memoAtts(ports).map((a) => a.id)).toEqual(before.slice(1).map((a) => a.id)));
    await waitFor(() => expect(screen.queryByTestId(`storage-memo-file-${att.id}`)).toBeNull());
    alert.mockRestore();
  });

  it('a moved file that is then deleted does not come back among the memo files', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await openStorage();
    const att = memoAtts(ports)[0]!;
    await fireEvent.press(screen.getByTestId('storage-memo-folder'));
    await fireEvent.press(screen.getByTestId(`storage-memo-file-${att.id}-menu`));
    await fireEvent.press(screen.getByTestId('storage-memo-move'));
    await fireEvent.press(await screen.findByTestId('storage-move-root'));
    await waitFor(() => expect(snap(ports).files.some((f) => f.transfer_id === att.id)).toBe(true));
    // off the memo, so the drawer entry is the only thing holding the file
    await waitFor(() => expect(memoAtts(ports).map((a) => a.id)).not.toContain(att.id));

    const entry = snap(ports).files.find((f) => f.transfer_id === att.id)!;
    await fireEvent.press(screen.getByTestId('storage-path-root'));
    await fireEvent.press(await screen.findByTestId(`storage-file-${entry.id}-menu`));
    await fireEvent.press(await screen.findByTestId('storage-file-delete'));
    await confirmDestructive(alert);
    await waitFor(() => expect(snap(ports).files.some((f) => f.transfer_id === att.id)).toBe(false));
    await fireEvent.press(screen.getByTestId('storage-memo-folder'));
    expect(screen.queryByTestId(`storage-memo-file-${att.id}`)).toBeNull();
    alert.mockRestore();
  });

  it('offers open, move and delete (no rename), and moving files it into the chosen folder', async () => {
    mockLocate.fn = jest.fn(async () => null);
    const { ports } = await openStorage();
    ports.chat.hideAttachment = jest.fn(ports.chat.hideAttachment);
    const att = memoAtts(ports)[0]!;
    const travel = folderNamed(ports, '여행');
    await fireEvent.press(screen.getByTestId('storage-memo-folder'));
    await fireEvent(screen.getByTestId(`storage-memo-file-${att.id}`), 'longPress');
    expect(await screen.findByTestId('storage-memo-open')).toBeTruthy();
    expect(screen.getByTestId('storage-memo-move')).toBeTruthy();
    expect(screen.getByTestId('storage-memo-delete')).toBeTruthy();
    expect(screen.queryByTestId('storage-file-rename')).toBeNull();
    expect(screen.queryByTestId('storage-file-delete')).toBeNull();
    await fireEvent.press(screen.getByTestId('storage-memo-open'));
    await waitFor(() => expect(mockLocate.fn).toHaveBeenCalledWith(expect.objectContaining({ id: att.id })));

    await fireEvent.press(screen.getByTestId(`storage-memo-file-${att.id}-menu`));
    await fireEvent.press(screen.getByTestId('storage-memo-move'));
    expect(await screen.findByTestId('storage-move-root')).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`storage-move-${travel.id}`));

    await waitFor(() => expect(ports.chat.hideAttachment).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ id: att.id }), travel.id));
    await waitFor(() => expect(snap(ports).files.some((f) => f.transfer_id === att.id && f.folder_id === travel.id)).toBe(true));
    expect(await screen.findByText(`"${att.name}" 파일을 옮겼어요`)).toBeTruthy();
    expect(screen.queryByTestId(`storage-memo-file-${att.id}`)).toBeNull();
    expect(screen.getByTestId('storage-list').props.data).toHaveLength(1);

    // it is now in the target folder
    await fireEvent.press(screen.getByTestId('storage-up'));
    await fireEvent.press(screen.getByTestId(`storage-folder-${travel.id}`));
    expect(screen.getByTestId(`storage-file-${snap(ports).files.find((f) => f.transfer_id === att.id)!.id}`)).toBeTruthy();
  });

  it('counts only what is not filed yet, hides itself when empty, and comes back when the entry is deleted', async () => {
    const { ports } = await openStorage();
    const [a, b] = memoAtts(ports);
    for (const att of [a!, b!]) await act(async () => void (await ports.storage.addExisting({ transferId: att.id, name: att.name, mimeType: att.mimeType, size: 0 }, null)));
    await waitFor(() => expect(screen.queryByTestId('storage-memo-folder')).toBeNull());

    const entry = snap(ports).files.find((f) => f.transfer_id === a!.id)!;
    await act(async () => void (await ports.storage.deleteFile(entry.id)));
    expect(await screen.findByTestId('storage-memo-folder')).toBeTruthy();
    expect(within(screen.getByTestId('storage-memo-folder')).getByText('1개 항목')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('storage-memo-folder'));
    expect(screen.getByTestId(`storage-memo-file-${a!.id}`)).toBeTruthy();
    expect(screen.queryByTestId(`storage-memo-file-${b!.id}`)).toBeNull();
  });

  it('leaves the folder when its last file is moved out', async () => {
    const { ports } = await openStorage();
    const [a, b] = memoAtts(ports);
    await act(async () => void (await ports.storage.addExisting({ transferId: b!.id, name: b!.name, mimeType: b!.mimeType, size: 0 }, null)));
    await fireEvent.press(screen.getByTestId('storage-memo-folder'));
    await fireEvent.press(screen.getByTestId(`storage-memo-file-${a!.id}-menu`));
    await fireEvent.press(screen.getByTestId('storage-memo-move'));
    await fireEvent.press(await screen.findByTestId('storage-move-root'));
    await waitFor(() => expect(screen.queryByTestId('storage-memo-folder')).toBeNull());
    expect(screen.getByTestId('storage-add')).toBeTruthy();
  });

  it('lists the memo attachments newest first, opens them, and offers no editing', async () => {
    mockLocate.fn = jest.fn(async () => null);
    const { ports } = await openStorage();
    await fireEvent.press(screen.getByTestId('storage-memo-folder'));
    const memoFiles = ports.chat.messages(notesIdOf(ports)).getSnapshot().flatMap((m) => m.attachments);
    expect(memoFiles).toHaveLength(2);
    const list = screen.getByTestId('storage-list');
    expect(list.props.data.map((r: { key: string }) => r.key)).toEqual([`m:${memoFiles[1]!.id}`, `m:${memoFiles[0]!.id}`]);

    // no add button; the hint line explains the folder
    expect(screen.queryByTestId('storage-add')).toBeNull();
    expect(screen.getByText('예전에 메모로 올린 파일이에요. 폴더로 옮겨 정리할 수 있어요.')).toBeTruthy();
    expect(screen.queryByTestId('storage-folder-menu')).toBeNull();
    expect(within(screen.getByTestId('storage-view')).queryByText('폴더는 3단계까지 만들 수 있어요')).toBeNull();

    // the PDF is fetched for its preview; the spreadsheet asks first, and 취소 fetches nothing
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await fireEvent.press(screen.getByTestId(`storage-memo-file-${memoFiles[0]!.id}`));
    await waitFor(() => expect(mockLocate.fn).toHaveBeenCalledWith(expect.objectContaining({ id: memoFiles[0]!.id })));
    await fireEvent.press(screen.getByTestId(`storage-memo-file-${memoFiles[1]!.id}`));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    await pressAlertButton(alert, '취소');
    expect(mockLocate.fn).toHaveBeenCalledTimes(1);
    alert.mockRestore();

    await fireEvent.press(screen.getByTestId('storage-up'));
    expect(screen.getByTestId('storage-add')).toBeTruthy();
  });

  it('is hidden when no memo has an attachment', async () => {
    const { ports } = await openStorage(undefined, { seed: false });
    expect(await screen.findByTestId('storage-view')).toBeTruthy();
    expect(screen.queryByTestId('storage-memo-folder')).toBeNull();
  });

  it('is not offered as a move target', async () => {
    const { ports } = await openStorage();
    await fireEvent.press(screen.getByTestId(`storage-file-${fileNamed(ports, 'IMG_0412.jpg').id}-menu`));
    await fireEvent.press(screen.getByTestId('storage-file-move'));
    const targets = await screen.findAllByTestId(/^storage-move-(?!sheet)/);
    expect(targets).toHaveLength(1 + snap(ports).folders.length);
  });
});

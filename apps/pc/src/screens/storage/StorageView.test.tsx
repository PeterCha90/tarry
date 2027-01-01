import { TarryError, createStorageApi } from '@tarry/client';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAttachmentCache } from '../../lib/attachmentLocal';
import { createMockClient } from '../../data/mock/client';
import type { ChatMessage, TarryClient } from '../../data/ports';
import { createBrowserNative } from '../../native/bridge';
import { renderWithProviders, type RenderAppOptions } from '../../test/render';
import { StorageScreen } from './StorageScreen';
import { StorageView } from './StorageView';

beforeEach(() => {
  resetAttachmentCache();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:thumb'), revokeObjectURL: vi.fn() }));
});

const folderNames = () => screen.queryAllByRole('button', { name: /폴더 열기$/ }).map((b) => b.getAttribute('aria-label')!.replace(' 폴더 열기', ''));
const fileNames = () => screen.queryAllByRole('button', { name: /열기$/ }).filter((b) => !/폴더 열기$/.test(b.getAttribute('aria-label')!)).map((b) => b.getAttribute('aria-label')!.replace(/ 열기$/, ''));
const tile = (name: string) => screen.getByRole('button', { name: `${name} 열기` }).closest('li') as HTMLElement;
const folderTile = (name: string) => screen.getByRole('button', { name: `${name} 폴더 열기` }).closest('li') as HTMLElement;

async function openStorage(opts: Omit<RenderAppOptions, 'route'> = {}) {
  localStorage.clear();
  const r = renderWithProviders(<StorageScreen />, opts);
  await screen.findByRole('navigation', { name: '폴더 경로' });
  return r;
}

/** The page itself is where files are dropped. */
const page = () => document.querySelector('.page') as HTMLElement;

async function enter(user: ReturnType<typeof renderWithProviders>['user'], ...names: string[]) {
  for (const n of names) await user.click(screen.getByRole('button', { name: `${n} 폴더 열기` }));
}

const notesId = (c: TarryClient) => c.chat.conversations.getSnapshot().find((x) => x.kind === 'notes')!.id;

describe('저장소 content', () => {
  it('lists subfolders first (by name), then files newest first', async () => {
    await openStorage();
    expect(folderNames()).toEqual(['문서', '사진', '여행']);
    expect(fileNames()).toEqual(['계약서 초안.pdf', '가계부.xlsx']);
    const all = screen.getAllByRole('listitem').filter((li) => li.classList.contains('storage-tile'));
    // folders come before files in the grid
    expect(all[0]).toContainElement(screen.getByRole('button', { name: '문서 폴더 열기' }));
    expect(all.at(-1)).toContainElement(screen.getByRole('button', { name: '가계부.xlsx 열기' }));
  });

  it('a folder tile shows its item count; a file tile shows name, size and date, with the full name in title', async () => {
    await openStorage();
    expect(within(folderTile('여행')).getByText('1개 항목')).toBeInTheDocument();
    const file = tile('계약서 초안.pdf');
    expect(within(file).getByText('계약서 초안.pdf')).toHaveAttribute('title', '계약서 초안.pdf');
    expect(file).toHaveTextContent(/471KB · \d+월 \d+일/);
  });

  it('has one title at the top level, and starts the path with that word inside a folder', async () => {
    const { user } = await openStorage();
    const nav = screen.getByRole('navigation', { name: '폴더 경로' });
    expect(screen.getByRole('heading', { name: '보관소' })).toBeInTheDocument();
    expect(nav.textContent).toBe('');
    expect(screen.queryByText('저장소')).toBeNull();
    await enter(user, '여행');
    expect(nav).toHaveTextContent('보관소여행');
  });

  it('entering folders shows their content; the breadcrumb goes back up', async () => {
    const { user } = await openStorage();
    await enter(user, '여행');
    const nav = screen.getByRole('navigation', { name: '폴더 경로' });
    expect(within(nav).getByRole('button', { name: '보관소' })).toBeInTheDocument();
    expect(within(nav).getByText('여행')).toHaveAttribute('aria-current', 'page');
    expect(folderNames()).toEqual(['도쿄 2026']);
    expect(fileNames()).toEqual([]);
    await enter(user, '도쿄 2026');
    expect(folderNames()).toEqual(['영수증']);
    expect(fileNames()).toEqual(['항공권.pdf', '숙소 사진.png']);
    await user.click(within(nav).getByRole('button', { name: '여행' }));
    expect(folderNames()).toEqual(['도쿄 2026']);
    await user.click(within(screen.getByRole('navigation', { name: '폴더 경로' })).getByRole('button', { name: '보관소' }));
    expect(folderNames()).toEqual(['문서', '사진', '여행']);
  });

  it('images with bytes show a thumbnail, other files and expired images show an icon', async () => {
    const { user, container } = await openStorage();
    await enter(user, '사진');
    await waitFor(() => expect(container.querySelectorAll('.storage-thumb img')).toHaveLength(3));
    await user.click(within(screen.getByRole('navigation', { name: '폴더 경로' })).getByRole('button', { name: '보관소' }));
    // a pdf never gets an img
    expect(tile('계약서 초안.pdf').querySelector('img')).toBeNull();
  });

  it('opening a file the app cannot show saves nothing until Download is pressed in the dialog', async () => {
    const onDownload = vi.fn();
    const onReveal = vi.fn();
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    await client.storage.upload(new File(['zip'], '자료.zip', { type: 'application/zip' }), null);
    const fetchAttachment = vi.spyOn(client.chat, 'fetchAttachment');
    const { user } = await openStorage({ client, native: createBrowserNative({ onDownload, onReveal }) });
    await user.click(screen.getByRole('button', { name: '자료.zip 열기' }));
    const dialog = await screen.findByRole('dialog', { name: '자료.zip' });
    expect(within(dialog).getByText(/미리 볼 수 없어요/)).toBeInTheDocument();
    expect(fetchAttachment).not.toHaveBeenCalled();
    expect(onDownload).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: '다운로드' }));
    await waitFor(() => expect(onDownload).toHaveBeenCalledWith('자료.zip', expect.anything()));
    await waitFor(() => expect(onReveal).toHaveBeenCalled());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('a file uploaded days ago does not expire: opening it fetches it', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    const old = client.storage.getSnapshot().files.find((f) => f.file_name === '항공권.pdf')!;
    expect(Date.now() - Date.parse(old.created_at)).toBeGreaterThan(3 * 86_400_000);
    const fetchAttachment = vi.spyOn(client.chat, 'fetchAttachment');
    const { user } = await openStorage({ client });
    await enter(user, '여행', '도쿄 2026');
    expect(tile('항공권.pdf')).not.toHaveTextContent('만료됨');
    await user.click(screen.getByRole('button', { name: '항공권.pdf 열기' }));
    await waitFor(() => expect(fetchAttachment).toHaveBeenCalledWith(expect.objectContaining({ id: old.transfer_id })));
  });

  it('a file that neither the server nor this PC has says it is not found, and can be deleted', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    const gone = client.storage.getSnapshot().files.find((f) => f.file_name === '가계부.xlsx')!;
    const real = client.storage.getSnapshot;
    const seen = new WeakMap<object, ReturnType<typeof real>>();
    client.storage.getSnapshot = () => {
      const s = real();
      if (!seen.has(s)) seen.set(s, { ...s, notFound: [gone.transfer_id] });
      return seen.get(s)!;
    };
    const fetchAttachment = vi.spyOn(client.chat, 'fetchAttachment');
    const { user } = await openStorage({ client });
    expect(tile('가계부.xlsx')).toHaveTextContent('파일을 찾을 수 없어요');
    expect(tile('계약서 초안.pdf')).not.toHaveTextContent('파일을 찾을 수 없어요');
    await user.click(screen.getByRole('button', { name: '가계부.xlsx 열기' }));
    // the toast: the tile's own line also carries the date
    expect(await screen.findByText('파일을 찾을 수 없어요')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fetchAttachment).not.toHaveBeenCalledWith(expect.objectContaining({ id: gone.transfer_id }));
    await user.click(within(tile('가계부.xlsx')).getByRole('button', { name: '가계부.xlsx 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '삭제' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '가계부.xlsx 열기' })).not.toBeInTheDocument());
  });

  /** The mock drawer with `name` reported as gone from the server. */
  function withNotFound(name: string) {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    const gone = client.storage.getSnapshot().files.find((f) => f.file_name === name)!;
    const real = client.storage.getSnapshot;
    const seen = new WeakMap<object, ReturnType<typeof real>>();
    client.storage.getSnapshot = () => {
      const s = real();
      if (!seen.has(s)) seen.set(s, { ...s, notFound: [gone.transfer_id] });
      return seen.get(s)!;
    };
    return { client, gone };
  }

  it('a file held on this PC still opens when the server says it is not found', async () => {
    const { client, gone } = withNotFound('가계부.xlsx');
    const native = createBrowserNative();
    native.readAttachment = async (id) => (id === gone.transfer_id ? { name: gone.file_name, bytes: new Uint8Array(1) } : null);
    const fetchAttachment = vi.spyOn(client.chat, 'fetchAttachment');
    const { user } = await openStorage({ client, native });
    await waitFor(() => expect(tile('가계부.xlsx')).not.toHaveTextContent('파일을 찾을 수 없어요'));
    await user.click(screen.getByRole('button', { name: '가계부.xlsx 열기' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '다운로드' }));
    await waitFor(() => expect(fetchAttachment).toHaveBeenCalledWith(expect.objectContaining({ id: gone.transfer_id })));
    expect(screen.queryByText('파일을 찾을 수 없어요')).not.toBeInTheDocument();
  });

  it('does not call a file missing while this PC’s copy is still being read', async () => {
    const { client } = withNotFound('가계부.xlsx');
    const native = createBrowserNative();
    native.readAttachment = () => new Promise(() => undefined);
    await openStorage({ client, native });
    expect(tile('가계부.xlsx')).not.toHaveTextContent('파일을 찾을 수 없어요');
  });

  it('an old memo attachment still expires by its transfer', async () => {
    const attachment = (id: string, name: string, expiresAt: string) => ({ id, name, size: 1, mime: null, expiresAt });
    const message = {
      id: 'm1',
      created_at: new Date().toISOString(),
      attachments: [attachment('t-old', 'old.zip', new Date(Date.now() - 1000).toISOString()), attachment('t-kept', 'kept.zip', '9999-01-01T00:00:00.000Z')],
    } as unknown as ChatMessage;
    const { user } = renderWithProviders(<StorageView messages={[message]} dropTarget={{ current: null }} onTakeOffMemo={async () => undefined} />);
    await user.click(await screen.findByRole('button', { name: '메모에 올린 파일 폴더 열기' }));
    expect(tile('old.zip')).toHaveTextContent('만료됨');
    expect(tile('kept.zip')).not.toHaveTextContent('만료됨');
    await user.click(screen.getByRole('button', { name: 'old.zip 열기' }));
    expect(await screen.findByText('다운로드 기간이 만료됐어요')).toBeInTheDocument();
  });

  it('the help button explains that files are kept until deleted, without any PC or time limit', async () => {
    const { user } = await openStorage();
    await user.click(screen.getByRole('button', { name: '저장소 안내' }));
    const dialog = await screen.findByRole('dialog', { name: '저장소는 이렇게 동작해요' });
    expect(within(dialog).getByText(/지울 때까지/)).toBeInTheDocument();
    expect(within(dialog).getByText(/1GB/)).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(/48|Core PC|복원|다시 가져/);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('empty storage and an empty folder have their own messages', async () => {
    const { user, client } = await openStorage({ mock: { demo: false } });
    expect(screen.getByText('아직 저장한 파일이 없어요')).toBeInTheDocument();
    expect(screen.getByText(/끌어다 놓거나/)).toBeInTheDocument();
    await client.storage.createFolder('빈 폴더', null);
    await enter(user, '빈 폴더');
    expect(await screen.findByText('이 폴더는 비어 있어요')).toBeInTheDocument();
  });
});

describe('저장소 folders', () => {
  it('creates a folder in the current folder; Enter confirms, but not during IME composition', async () => {
    const { user, client } = await openStorage();
    await enter(user, '문서');
    await user.click(screen.getByRole('button', { name: '새 폴더' }));
    const input = screen.getByRole('textbox', { name: '폴더 이름' });
    await user.type(input, '계약');
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(client.storage.getSnapshot().folders.some((f) => f.name === '계약')).toBe(false);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(client.storage.getSnapshot().folders.find((f) => f.name === '계약')).toBeTruthy());
    const docs = client.storage.getSnapshot().folders.find((f) => f.name === '문서')!;
    expect(client.storage.getSnapshot().folders.find((f) => f.name === '계약')!.parent_id).toBe(docs.id);
    expect(await screen.findByRole('button', { name: '계약 폴더 열기' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the server message and keeps the dialog open when the name is taken; Esc cancels', async () => {
    const { user } = await openStorage();
    await user.click(screen.getByRole('button', { name: '새 폴더' }));
    await user.type(screen.getByRole('textbox', { name: '폴더 이름' }), '사진{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('같은 이름의 폴더가 이미 있어요');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('disables 새 폴더 with a tooltip at the third level', async () => {
    const { user } = await openStorage();
    expect(screen.getByRole('button', { name: '새 폴더' })).toBeEnabled();
    await enter(user, '여행', '도쿄 2026');
    expect(screen.getByRole('button', { name: '새 폴더' })).toBeEnabled();
    await enter(user, '영수증');
    const btn = screen.getByRole('button', { name: '새 폴더' });
    expect(btn).toBeDisabled();
    expect(btn.parentElement).toHaveAttribute('title', '폴더는 3단계까지 만들 수 있어요');
    // uploading is still fine there
    expect(screen.getByRole('button', { name: '파일 올리기' })).toBeEnabled();
  });

  it('renames a folder from its menu', async () => {
    const { user, client } = await openStorage();
    await user.click(within(folderTile('문서')).getByRole('button', { name: '문서 폴더 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '이름 바꾸기' }));
    const input = screen.getByRole('textbox', { name: '폴더 이름' });
    expect(input).toHaveValue('문서');
    await user.clear(input);
    await user.type(input, '서류{Enter}');
    await waitFor(() => expect(client.storage.getSnapshot().folders.some((f) => f.name === '서류')).toBe(true));
    expect(await screen.findByRole('button', { name: '서류 폴더 열기' })).toBeInTheDocument();
  });

  it('deleting a folder asks first, removes its subfolders and moves its files to the top level', async () => {
    const { user, client } = await openStorage();
    await user.click(within(folderTile('여행')).getByRole('button', { name: '여행 폴더 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '삭제' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('폴더와 하위 폴더가 삭제되고, 안의 파일은 저장소 맨 위로 옮겨져요.');
    expect(client.storage.getSnapshot().folders).toHaveLength(5);
    await user.click(within(dialog).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(client.storage.getSnapshot().folders.map((f) => f.name).sort()).toEqual(['문서', '사진']));
    // the files that lived below 여행 are now at the top
    expect(await screen.findByRole('button', { name: '항공권.pdf 열기' })).toBeInTheDocument();
    expect(client.storage.getSnapshot().files.every((f) => f.folder_id === null || client.storage.getSnapshot().folders.some((x) => x.id === f.folder_id))).toBe(true);
  });
});

describe('저장소 files', () => {
  it('uploads into the current folder through the button', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const upload = vi.spyOn(client.storage, 'upload');
    const { user } = await openStorage({ client });
    await enter(user, '사진');
    const photos = client.storage.getSnapshot().folders.find((f) => f.name === '사진')!;
    const file = new File(['hello'], 'new.txt', { type: 'text/plain' });
    await user.upload(screen.getByTestId('storage-input'), file);
    await waitFor(() => expect(upload).toHaveBeenCalledWith(file, photos.id, expect.any(Function), expect.any(AbortSignal)));
    expect(await screen.findByRole('button', { name: 'new.txt 열기' })).toBeInTheDocument();
  });

  it('uploads dropped files to the current folder and shows the drop overlay while dragging', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const upload = vi.spyOn(client.storage, 'upload');
    await openStorage({ client });
    const pane = page();
    const files = [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')];
    fireEvent.dragEnter(pane, { dataTransfer: { types: ['Files'], files } });
    expect(await screen.findByTestId('drop-overlay')).toHaveTextContent('저장소에 올라가요');
    fireEvent.drop(pane, { dataTransfer: { types: ['Files'], files } });
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    expect(upload).toHaveBeenCalledWith(files[0], null, expect.any(Function), expect.any(AbortSignal));
    expect(await screen.findByRole('button', { name: 'b.txt 열기' })).toBeInTheDocument();
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
  });

  it('shows per-file progress while uploading', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    let report!: (p: { sent: number; total: number }) => void;
    let finish!: () => void;
    client.storage.upload = (f, _folder, onProgress) =>
      new Promise((resolve) => {
        report = onProgress!;
        finish = () => resolve({ id: 'x' } as never);
        void f;
      });
    const { user } = await openStorage({ client });
    await user.upload(screen.getByTestId('storage-input'), new File(['12345678'], 'big.bin'));
    const bar = await screen.findByRole('progressbar', { name: 'big.bin 업로드 진행률' });
    expect(bar).toHaveAttribute('aria-valuenow', '0');
    report({ sent: 4, total: 8 });
    await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '50'));
    finish();
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
  });

  it('an upload in progress can be cancelled: it stops without an error and the next file still uploads', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const signals: AbortSignal[] = [];
    client.storage.upload = (f, _folder, _onProgress, signal) =>
      new Promise((resolve, reject) => {
        signals.push(signal!);
        // the first file hangs until it is cancelled, like the relay client; the second lands at once
        if (f.name === 'big.bin') signal!.addEventListener('abort', () => reject(new Error('upload aborted')));
        else resolve({ id: 'x' } as never);
      });
    const { user } = await openStorage({ client });
    await user.upload(screen.getByTestId('storage-input'), [new File(['12345678'], 'big.bin'), new File(['1'], 'next.txt')]);
    await screen.findByRole('progressbar', { name: 'big.bin 업로드 진행률' });
    await user.click(screen.getByRole('button', { name: 'big.bin 업로드 취소' }));
    expect(signals[0]!.aborted).toBe(true);
    await waitFor(() => expect(signals).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
    expect(screen.queryByText(/올리지 못했어요/)).not.toBeInTheDocument();
  });

  it('a failed upload shows an error and leaves no entry; an oversized file is refused before uploading', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const upload = vi.spyOn(client.storage, 'upload').mockRejectedValueOnce(new Error('relay down'));
    const { user } = await openStorage({ client });
    const before = client.storage.getSnapshot().files.length;
    await user.upload(screen.getByTestId('storage-input'), new File(['x'], 'bad.txt'));
    expect(await screen.findByText('bad.txt을(를) 올리지 못했어요: relay down')).toBeInTheDocument();
    expect(client.storage.getSnapshot().files).toHaveLength(before);
    expect(screen.queryByRole('button', { name: 'bad.txt 열기' })).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    upload.mockClear();
    const big = new File(['x'], 'huge.bin');
    Object.defineProperty(big, 'size', { value: 101 * 1024 * 1024 });
    await user.upload(screen.getByTestId('storage-input'), big);
    expect(await screen.findByText(/huge\.bin은\(는\) 100MB를 넘어서/)).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  });

  it('says the storage is full when an upload is over the limit, and adds nothing', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    vi.spyOn(client.storage, 'upload').mockRejectedValueOnce(new TarryError('quota_exceeded', 'quota_exceeded'));
    const { user } = await openStorage({ client });
    const before = client.storage.getSnapshot().files.length;
    await user.upload(screen.getByTestId('storage-input'), new File(['x'], 'over.txt'));
    expect(await screen.findByText('저장 공간이 가득 찼어요. 파일을 지운 뒤 다시 올려 주세요')).toBeInTheDocument();
    expect(client.storage.getSnapshot().files).toHaveLength(before);
    expect(screen.queryByRole('button', { name: 'over.txt 열기' })).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('moves a file into a folder from its menu', async () => {
    const { user, client } = await openStorage();
    await user.click(within(tile('가계부.xlsx')).getByRole('button', { name: '가계부.xlsx 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '폴더로 이동' }));
    const dialog = await screen.findByRole('dialog');
    // the top level is offered (and is where the file is now); nested folders are listed too
    expect(within(dialog).getByRole('button', { name: /저장소 맨 위/ })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '영수증' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '문서' }));
    const docs = client.storage.getSnapshot().folders.find((f) => f.name === '문서')!;
    await waitFor(() => expect(client.storage.getSnapshot().files.find((f) => f.file_name === '가계부.xlsx')!.folder_id).toBe(docs.id));
    await waitFor(() => expect(screen.queryByRole('button', { name: '가계부.xlsx 열기' })).not.toBeInTheDocument());
  });

  it('moves a file back to the top of storage', async () => {
    const { user, client } = await openStorage();
    await enter(user, '문서');
    await user.click(within(tile('회의록.txt')).getByRole('button', { name: '회의록.txt 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '폴더로 이동' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /저장소 맨 위/ }));
    await waitFor(() => expect(client.storage.getSnapshot().files.find((f) => f.file_name === '회의록.txt')!.folder_id).toBeNull());
  });

  it('renames a file from its menu', async () => {
    const { user, client } = await openStorage();
    await user.click(within(tile('가계부.xlsx')).getByRole('button', { name: '가계부.xlsx 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '이름 바꾸기' }));
    const input = screen.getByRole('textbox', { name: '파일 이름' });
    expect(input).toHaveValue('가계부.xlsx');
    await user.clear(input);
    await user.type(input, '2026 가계부.xlsx{Enter}');
    await waitFor(() => expect(client.storage.getSnapshot().files.some((f) => f.file_name === '2026 가계부.xlsx')).toBe(true));
    expect(await screen.findByRole('button', { name: '2026 가계부.xlsx 열기' })).toBeInTheDocument();
  });

  it('deletes a file after a confirmation that says copies on devices stay', async () => {
    const { user, client } = await openStorage();
    await user.click(within(tile('가계부.xlsx')).getByRole('button', { name: '가계부.xlsx 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '삭제' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('저장소에서 삭제할까요? 이미 기기에 내려받은 사본은 그대로 남아요.');
    // cancelling keeps the file
    await user.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(client.storage.getSnapshot().files.some((f) => f.file_name === '가계부.xlsx')).toBe(true);
    await user.click(within(tile('가계부.xlsx')).getByRole('button', { name: '가계부.xlsx 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '삭제' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(client.storage.getSnapshot().files.some((f) => f.file_name === '가계부.xlsx')).toBe(false));
    expect(screen.queryByRole('button', { name: '가계부.xlsx 열기' })).not.toBeInTheDocument();
  });

  it('the file menu is keyboard operable: arrows move, Esc closes and returns focus to the button', async () => {
    const { user } = await openStorage();
    const trigger = within(tile('가계부.xlsx')).getByRole('button', { name: '가계부.xlsx 메뉴' });
    trigger.focus();
    await user.keyboard('{Enter}');
    const items = screen.getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['열기', '다운로드', '폴더로 이동', '이름 바꾸기', '삭제']);
    expect(items[0]).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(items[2]).toHaveFocus();
    await user.keyboard('{ArrowUp}{End}');
    expect(items[4]).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

describe('저장소 selection mode', () => {
  const pickButton = (name: string) => screen.getByRole('button', { name: `${name} 선택` });

  it('picks tiles instead of opening them, and deletes what is picked in one go', async () => {
    const { user } = await openStorage();
    await user.click(screen.getByRole('button', { name: '선택' }));
    // tiles no longer open, and the per-tile menus are away
    expect(fileNames()).toEqual([]);
    expect(screen.queryByRole('button', { name: /메뉴/ })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('0개 선택됨');
    expect(screen.getByRole('button', { name: '삭제' })).toBeDisabled();

    await user.click(pickButton('가계부.xlsx'));
    await user.click(pickButton('사진'));
    expect(pickButton('가계부.xlsx')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('2개 선택됨');
    // a second click takes it out again
    await user.click(pickButton('사진'));
    await user.click(pickButton('사진'));
    expect(screen.getByRole('status')).toHaveTextContent('2개 선택됨');

    await user.click(screen.getByRole('button', { name: '삭제' }));
    const dialog = await screen.findByRole('dialog', { name: '2개 항목을 삭제할까요?' });
    expect(dialog).toHaveTextContent('파일은 저장소에서 삭제돼요');
    expect(dialog).toHaveTextContent('안의 파일은 저장소 맨 위로 옮겨져요');
    await user.click(within(dialog).getByRole('button', { name: '삭제' }));
    expect(await screen.findByText('2개 삭제됨')).toBeInTheDocument();
    // the mode is over: tiles open again, and only what was picked is gone
    await waitFor(() => expect(folderNames()).toEqual(['문서', '여행']));
    expect(fileNames()).not.toContain('가계부.xlsx');
    expect(fileNames()).toContain('계약서 초안.pdf');
    expect(screen.getByRole('button', { name: '선택' })).toBeInTheDocument();
  });

  it('전체 선택 picks everything on this level and turns into 선택 해제', async () => {
    const { user } = await openStorage();
    await user.click(screen.getByRole('button', { name: '선택' }));
    await user.click(screen.getByRole('button', { name: '전체 선택' }));
    expect(screen.getByRole('status')).toHaveTextContent('5개 선택됨');
    expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(5);
    await user.click(screen.getByRole('button', { name: '선택 해제' }));
    expect(screen.getByRole('status')).toHaveTextContent('0개 선택됨');
    expect(screen.getByRole('button', { name: '전체 선택' })).toBeInTheDocument();
  });

  it('취소 and Escape leave the mode with nothing deleted', async () => {
    const { user } = await openStorage();
    await user.click(screen.getByRole('button', { name: '선택' }));
    await user.click(pickButton('문서'));
    await user.click(screen.getByRole('button', { name: '취소' }));
    expect(folderNames()).toEqual(['문서', '사진', '여행']);
    await user.click(screen.getByRole('button', { name: '선택' }));
    // the earlier pick is forgotten
    expect(screen.getByRole('status')).toHaveTextContent('0개 선택됨');
    await user.keyboard('{Escape}');
    expect(folderNames()).toEqual(['문서', '사진', '여행']);
  });

  it('says how many could not be deleted, and keeps those', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const real = client.storage.deleteFolder;
    vi.spyOn(client.storage, 'deleteFolder').mockImplementation(async (id) => {
      const name = client.storage.getSnapshot().folders.find((f) => f.id === id)?.name;
      if (name === '여행') throw new Error('offline');
      return real(id);
    });
    const { user } = await openStorage({ client });
    await user.click(screen.getByRole('button', { name: '선택' }));
    await user.click(pickButton('여행'));
    await user.click(pickButton('사진'));
    await user.click(screen.getByRole('button', { name: '삭제' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '삭제' }));
    expect(await screen.findByText('1개 삭제됨, 1개는 삭제하지 못했어요')).toBeInTheDocument();
    await waitFor(() => expect(folderNames()).toEqual(['문서', '여행']));
  });

  it('the built-in memo folder cannot be picked, and going to another folder ends the mode', async () => {
    const { user, client } = await openStorage();
    await client.chat.send(notesId(client), { text: '첨부', engine: null, attachments: [new File(['x'], '메모첨부.txt', { type: 'text/plain' })] });
    await screen.findByRole('button', { name: '메모에 올린 파일 폴더 열기' });
    await user.click(screen.getByRole('button', { name: '선택' }));
    expect(pickButton('메모에 올린 파일')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '전체 선택' }));
    expect(screen.getByRole('status')).toHaveTextContent('5개 선택됨');
    await user.click(screen.getByRole('button', { name: '취소' }));
    await enter(user, '문서');
    expect(screen.queryByRole('status', { name: /선택됨/ })).not.toBeInTheDocument();
  });
});

describe('메모에 올린 파일', () => {
  it('is hidden while the notes have no memo attachments', async () => {
    await openStorage();
    expect(screen.queryByRole('button', { name: '메모에 올린 파일 폴더 열기' })).not.toBeInTheDocument();
  });

  it('lists every memo attachment newest first, without rename, and is not a move target', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const id = notesId(client);
    await client.chat.send(id, { text: '', engine: null, attachments: [new File(['1'], 'old.pdf')] });
    await new Promise((r) => setTimeout(r, 5));
    await client.chat.send(id, { text: 'hi', engine: null, attachments: [new File(['2'], 'new.pdf')] });
    const { user } = await openStorage({ client });
    // it sits at the top level, first
    expect(screen.getAllByRole('listitem').find((li) => li.classList.contains('storage-tile'))).toContainElement(screen.getByRole('button', { name: '메모에 올린 파일 폴더 열기' }));
    expect(within(folderTile('메모에 올린 파일')).queryByRole('button', { name: /메뉴/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '메모에 올린 파일 폴더 열기' }));
    const nav = screen.getByRole('navigation', { name: '폴더 경로' });
    expect(within(nav).getByText('메모에 올린 파일')).toHaveAttribute('aria-current', 'page');
    expect(fileNames()).toEqual(['new.pdf', 'old.pdf']);
    // no toolbar actions and no empty-state upload hint; each file has its own menu
    expect(screen.getAllByRole('button', { name: /메뉴/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: '새 폴더' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '파일 올리기' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('storage-input')).not.toBeInTheDocument();
    // dropping files does nothing here
    const upload = vi.spyOn(client.storage, 'upload');
    const pane = page();
    fireEvent.drop(pane, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'x.txt')] } });
    expect(upload).not.toHaveBeenCalled();
    // opening still works
    const onDownload = vi.spyOn(client.chat, 'fetchAttachment');
    await user.click(screen.getByRole('button', { name: 'new.pdf 열기' }));
    await waitFor(() => expect(onDownload).toHaveBeenCalled());
    // and it is never offered as a place to move a storage file
    await user.click(within(nav).getByRole('button', { name: '보관소' }));
    await user.click(within(tile('가계부.xlsx')).getByRole('button', { name: '가계부.xlsx 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '폴더로 이동' }));
    expect(within(await screen.findByRole('dialog')).queryByRole('button', { name: /메모에 올린 파일/ })).not.toBeInTheDocument();
  });
});

const DRAG = 'application/x-tarry-storage-file';
const dt = () => ({ types: [DRAG], setData: vi.fn(), getData: vi.fn(), effectAllowed: 'uninitialized', dropEffect: 'none' });

async function clientWithMemoFiles() {
  const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
  await client.chat.send(notesId(client), { text: '', engine: null, attachments: [new File(['1'], 'old.pdf')] });
  return client;
}

describe('메모에 올린 파일 → 폴더로 이동', () => {
  it('offers open, move and delete for a memo item (no rename), and says it can be moved', async () => {
    const client = await clientWithMemoFiles();
    const { user } = await openStorage({ client });
    await user.click(screen.getByRole('button', { name: '메모에 올린 파일 폴더 열기' }));
    expect(screen.getByText('예전에 메모로 올린 파일이에요. 폴더로 옮겨 정리할 수 있어요.')).toBeInTheDocument();
    await user.click(within(tile('old.pdf')).getByRole('button', { name: 'old.pdf 메뉴' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['열기', '다운로드', '폴더로 이동', '삭제']);
  });

  it('deleting a memo item asks first, then takes the file out of its note as well', async () => {
    const client = await clientWithMemoFiles();
    const deleteAttachment = vi.spyOn(client.chat, 'deleteAttachment');
    const notes = notesId(client);
    const attachmentsNow = () => client.chat.messages(notes).getSnapshot().messages.flatMap((m) => m.attachments.map((a) => a.name));
    expect(attachmentsNow()).toEqual(['old.pdf']);
    const { user } = await openStorage({ client });
    await user.click(screen.getByRole('button', { name: '메모에 올린 파일 폴더 열기' }));
    await user.click(within(tile('old.pdf')).getByRole('button', { name: 'old.pdf 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '삭제' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('메모에서도 함께 지워지고, 다시 받을 수 없어요.')).toBeInTheDocument();
    // nothing is deleted until the confirm
    expect(deleteAttachment).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(deleteAttachment).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ name: 'old.pdf' })));
    await waitFor(() => expect(attachmentsNow()).toEqual([]));
    // it was the only memo file, so the built-in folder is gone and we are back at the top
    await waitFor(() => expect(screen.queryByRole('button', { name: '메모에 올린 파일 폴더 열기' })).not.toBeInTheDocument());
  });

  it('moving a memo item files the existing upload and takes it off its note', async () => {
    const client = await clientWithMemoFiles();
    const addExisting = vi.spyOn(client.storage, 'addExisting');
    const { user } = await openStorage({ client });
    await user.click(screen.getByRole('button', { name: '메모에 올린 파일 폴더 열기' }));
    await user.click(within(tile('old.pdf')).getByRole('button', { name: 'old.pdf 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '폴더로 이동' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '문서' }));
    const docs = client.storage.getSnapshot().folders.find((f) => f.name === '문서')!;
    await waitFor(() => expect(addExisting).toHaveBeenCalledWith(expect.objectContaining({ name: 'old.pdf', size: 1, transferId: expect.any(String) }), docs.id));
    expect(await screen.findByText('old.pdf을(를) 옮겼어요')).toBeInTheDocument();
    // it was the only memo file, so the built-in folder is gone and we are back at the top
    await waitFor(() => expect(screen.queryByRole('button', { name: '메모에 올린 파일 폴더 열기' })).not.toBeInTheDocument());
    const entry = client.storage.getSnapshot().files.find((f) => f.file_name === 'old.pdf')!;
    expect(entry.folder_id).toBe(docs.id);
    await enter(user, '문서');
    expect(fileNames()).toContain('old.pdf');
    const onNotes = () => client.chat.messages(notesId(client)).getSnapshot().messages.flatMap((m) => m.attachments.map((x) => x.name));
    expect(onNotes()).toEqual([]);
    // deleting the entry really deletes the file: nothing puts it back in the built-in folder
    await client.storage.deleteFile(entry.id);
    await user.click(within(screen.getByRole('navigation', { name: '폴더 경로' })).getByRole('button', { name: '보관소' }));
    await waitFor(() => expect(folderNames()).toContain('문서'));
    expect(screen.queryByRole('button', { name: '메모에 올린 파일 폴더 열기' })).not.toBeInTheDocument();
  });

  /** The real `deleteFile` of `@tarry/client` (and so its rule for the server copy) over the mock account's rows. */
  function serverDeleteRule(client: TarryClient, remove: (transferId: string) => Promise<void>) {
    const deleteEntry = client.storage.deleteFile;
    const from = (table: string) => {
      const ops: Record<string, unknown[]> = {};
      const answer = async () => {
        const entries = client.storage.getSnapshot().files;
        if (ops.delete) {
          const gone = entries.find((f) => f.id === ops.eq![1])!;
          await deleteEntry(gone.id);
          return { data: { transfer_id: gone.transfer_id }, error: null };
        }
        const notes = client.chat.messages(notesId(client)).getSnapshot().messages;
        const data = table === 'messages'
          ? notes.filter((m) => m.attachments.some((x) => x.id === (ops.contains![1] as string[])[0]))
          : entries.filter((f) => f.transfer_id === ops.eq![1]);
        return { data, error: null };
      };
      const query: unknown = new Proxy({}, {
        get: (_t, name: string) =>
          name === 'then'
            ? (done: (v: unknown) => void, fail: (e: unknown) => void) => void answer().then(done, fail)
            : (...args: unknown[]) => ((ops[name] = args), query),
      });
      return query;
    };
    const api = createStorageApi({ supabase: { from }, relay: { remove } } as never);
    client.storage.deleteFile = (id) => api.deleteFile(id);
  }

  async function moveToDocs(user: ReturnType<typeof renderWithProviders>['user']) {
    await user.click(screen.getByRole('button', { name: '메모에 올린 파일 폴더 열기' }));
    await user.click(within(tile('old.pdf')).getByRole('button', { name: 'old.pdf 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '폴더로 이동' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '문서' }));
  }

  it('after a move, deleting the drawer file removes the server copy once', async () => {
    const client = await clientWithMemoFiles();
    const remove = vi.fn(async () => undefined);
    serverDeleteRule(client, remove);
    const { user } = await openStorage({ client });
    await moveToDocs(user);
    await screen.findByText('old.pdf을(를) 옮겼어요');
    await enter(user, '문서');
    await user.click(within(tile('old.pdf')).getByRole('button', { name: 'old.pdf 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '삭제' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
    expect(client.storage.getSnapshot().files.some((f) => f.file_name === 'old.pdf')).toBe(false);
    await user.click(within(screen.getByRole('navigation', { name: '폴더 경로' })).getByRole('button', { name: '보관소' }));
    expect(screen.queryByRole('button', { name: '메모에 올린 파일 폴더 열기' })).not.toBeInTheDocument();
  });

  it.each(['making the drawer entry', 'taking it off the note'])('keeps the file when a move fails at %s', async (step) => {
    const client = await clientWithMemoFiles();
    const onNotes = () => client.chat.messages(notesId(client)).getSnapshot().messages.flatMap((m) => m.attachments.map((x) => x.name));
    const hide = vi.fn(client.chat.hideAttachment);
    client.chat.hideAttachment = hide;
    if (step === 'making the drawer entry') client.storage.addExisting = vi.fn(async () => Promise.reject(new Error('offline')));
    else hide.mockRejectedValue(new Error('offline'));
    const { user } = await openStorage({ client });
    await moveToDocs(user);
    expect(await screen.findByText('offline')).toBeInTheDocument();
    // still on its note; in the drawer too once the entry was made
    expect(onNotes()).toEqual(['old.pdf']);
    const stored = client.storage.getSnapshot().files.some((f) => f.file_name === 'old.pdf');
    expect(stored).toBe(step === 'taking it off the note');
    if (step === 'making the drawer entry') expect(hide).not.toHaveBeenCalled();
  });
});

describe('저장소 drag and drop', () => {
  it('dragging a file tile onto a folder tile moves it; the dragged tile dims and the target highlights', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const moveFile = vi.spyOn(client.storage, 'moveFile');
    await openStorage({ client });
    const docs = client.storage.getSnapshot().folders.find((f) => f.name === '문서')!;
    const file = tile('가계부.xlsx');
    expect(file).toHaveAttribute('draggable', 'true');
    fireEvent.dragStart(file, { dataTransfer: dt() });
    expect(file).toHaveClass('is-dragging');
    fireEvent.dragOver(folderTile('문서'), { dataTransfer: dt() });
    expect(folderTile('문서')).toHaveClass('is-drop-over');
    fireEvent.drop(folderTile('문서'), { dataTransfer: dt() });
    await waitFor(() => expect(moveFile).toHaveBeenCalledWith(client.storage.getSnapshot().files.find((f) => f.file_name === '가계부.xlsx')!.id, docs.id));
    expect(await screen.findByText('가계부.xlsx을(를) 옮겼어요')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: '가계부.xlsx 열기' })).not.toBeInTheDocument());
  });

  it('dropping on the folder the file is already in does nothing', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const moveFile = vi.spyOn(client.storage, 'moveFile');
    const { user } = await openStorage({ client });
    await enter(user, '문서');
    const nav = screen.getByRole('navigation', { name: '폴더 경로' });
    fireEvent.dragStart(tile('회의록.txt'), { dataTransfer: dt() });
    const current = within(nav).getByText('문서').closest('li') as HTMLElement;
    fireEvent.dragOver(current, { dataTransfer: dt() });
    expect(current).not.toHaveClass('crumb-drop-over');
    fireEvent.drop(current, { dataTransfer: dt() });
    expect(moveFile).not.toHaveBeenCalled();
    // top level in the top-level view: a file already at the top
    await user.click(within(nav).getByRole('button', { name: '보관소' }));
    fireEvent.dragStart(tile('가계부.xlsx'), { dataTransfer: dt() });
    // the page header already says where this is: no crumb to drop on
    expect(within(screen.getByRole('navigation', { name: '폴더 경로' })).queryByRole('listitem')).toBeNull();
    expect(moveFile).not.toHaveBeenCalled();
  });

  it('an internal drag does not show the upload overlay or upload anything', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const upload = vi.spyOn(client.storage, 'upload');
    await openStorage({ client });
    const pane = page();
    fireEvent.dragStart(tile('가계부.xlsx'), { dataTransfer: dt() });
    fireEvent.dragEnter(pane, { dataTransfer: dt() });
    fireEvent.dragOver(pane, { dataTransfer: dt() });
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
    fireEvent.drop(pane, { dataTransfer: dt() });
    expect(upload).not.toHaveBeenCalled();
  });

  it('dropping on a breadcrumb part moves the file to that folder, and on 보관소 to the top level', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const moveFile = vi.spyOn(client.storage, 'moveFile');
    const { user } = await openStorage({ client });
    await enter(user, '여행', '도쿄 2026');
    const trips = client.storage.getSnapshot().folders.find((f) => f.name === '여행')!;
    const nav = () => screen.getByRole('navigation', { name: '폴더 경로' });
    const flight = client.storage.getSnapshot().files.find((f) => f.file_name === '항공권.pdf')!;
    fireEvent.dragStart(tile('항공권.pdf'), { dataTransfer: dt() });
    const crumb = within(nav()).getByRole('button', { name: '여행' }).closest('li') as HTMLElement;
    fireEvent.dragOver(crumb, { dataTransfer: dt() });
    expect(crumb).toHaveClass('crumb-drop-over');
    fireEvent.drop(crumb, { dataTransfer: dt() });
    await waitFor(() => expect(moveFile).toHaveBeenCalledWith(flight.id, trips.id));
    await waitFor(() => expect(screen.queryByRole('button', { name: '항공권.pdf 열기' })).not.toBeInTheDocument());
    const hotel = client.storage.getSnapshot().files.find((f) => f.file_name === '숙소 사진.png')!;
    fireEvent.dragStart(tile('숙소 사진.png'), { dataTransfer: dt() });
    fireEvent.drop(within(nav()).getByRole('button', { name: '보관소' }).closest('li') as HTMLElement, { dataTransfer: dt() });
    await waitFor(() => expect(moveFile).toHaveBeenCalledWith(hotel.id, null));
  });

  it('a memo item dropped on a folder (or the 보관소 crumb) files the existing upload; the built-in folder is no drop target', async () => {
    const client = await clientWithMemoFiles();
    const addExisting = vi.spyOn(client.storage, 'addExisting');
    const { user } = await openStorage({ client });
    // the built-in tile itself never highlights nor accepts a drop
    fireEvent.dragStart(tile('계약서 초안.pdf'), { dataTransfer: dt() });
    fireEvent.dragOver(folderTile('메모에 올린 파일'), { dataTransfer: dt() });
    expect(folderTile('메모에 올린 파일')).not.toHaveClass('is-drop-over');
    fireEvent.drop(folderTile('메모에 올린 파일'), { dataTransfer: dt() });
    expect(addExisting).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '메모에 올린 파일 폴더 열기' }));
    fireEvent.dragStart(tile('old.pdf'), { dataTransfer: dt() });
    fireEvent.drop(within(screen.getByRole('navigation', { name: '폴더 경로' })).getByRole('button', { name: '보관소' }).closest('li') as HTMLElement, { dataTransfer: dt() });
    await waitFor(() => expect(addExisting).toHaveBeenCalledWith(expect.objectContaining({ name: 'old.pdf' }), null));
    expect(await screen.findByText('old.pdf을(를) 옮겼어요')).toBeInTheDocument();
  });

  it('a failed drop shows a danger toast', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    vi.spyOn(client.storage, 'moveFile').mockRejectedValueOnce(new Error('nope'));
    await openStorage({ client });
    fireEvent.dragStart(tile('가계부.xlsx'), { dataTransfer: dt() });
    fireEvent.drop(folderTile('문서'), { dataTransfer: dt() });
    expect(await screen.findByText('nope')).toBeInTheDocument();
  });
});

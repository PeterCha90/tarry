import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAttachmentCache } from '../../lib/attachmentLocal';
import { createMockClient } from '../../data/mock/client';
import type { TarryClient } from '../../data/ports';
import { createBrowserNative } from '../../native/bridge';
import { renderApp, type RenderAppOptions } from '../../test/render';

beforeEach(() => {
  resetAttachmentCache();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:thumb'), revokeObjectURL: vi.fn() }));
});

const folderNames = () => screen.queryAllByRole('button', { name: /폴더 열기$/ }).map((b) => b.getAttribute('aria-label')!.replace(' 폴더 열기', ''));
const fileNames = () => screen.queryAllByRole('button', { name: /열기$/ }).filter((b) => !/폴더 열기$/.test(b.getAttribute('aria-label')!)).map((b) => b.getAttribute('aria-label')!.replace(/ 열기$/, ''));
const tile = (name: string) => screen.getByRole('button', { name: `${name} 열기` }).closest('li') as HTMLElement;
const folderTile = (name: string) => screen.getByRole('button', { name: `${name} 폴더 열기` }).closest('li') as HTMLElement;

async function openNotes(opts: RenderAppOptions = {}) {
  const r = renderApp({ route: '/chat', ...opts });
  await r.user.click(await screen.findByRole('button', { name: /보관소/ }));
  await screen.findByRole('region', { name: '보관소' });
  return r;
}

async function openStorage(opts: RenderAppOptions = {}) {
  const r = await openNotes(opts);
  await r.user.click(screen.getByRole('tab', { name: '저장소' }));
  await screen.findByRole('navigation', { name: '폴더 경로' });
  return r;
}

async function enter(user: ReturnType<typeof renderApp>['user'], ...names: string[]) {
  for (const n of names) await user.click(screen.getByRole('button', { name: `${n} 폴더 열기` }));
}

const notesId = (c: TarryClient) => c.chat.conversations.getSnapshot().find((x) => x.kind === 'notes')!.id;

describe('보관소 tabs', () => {
  it('shows 메모장 and 저장소 tabs only in the notes conversation, with 메모장 first', async () => {
    const { user } = renderApp({ route: '/chat' });
    await screen.findByText('이번 주 계획 세우기');
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /보관소/ }));
    await screen.findByRole('region', { name: '보관소' });
    const tabs = within(screen.getByRole('tablist', { name: '보관소 보기' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['메모장', '저장소']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    // back to a normal chat: no tabs, the composer is the chat's
    await user.click(screen.getByText('이번 주 계획 세우기', { selector: '.conv-title' }));
    await waitFor(() => expect(screen.queryByRole('tablist')).not.toBeInTheDocument());
  });

  it('the notes pane has no memo composer or message list; the storage tab shows the file drawer', async () => {
    const { user } = await openNotes();
    expect(screen.queryByRole('textbox', { name: '메시지 입력' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '메모' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: '폴더 경로' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '저장소' }));
    expect(await screen.findByRole('navigation', { name: '폴더 경로' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '메시지 입력' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '메모장' }));
    expect(screen.queryByRole('navigation', { name: '폴더 경로' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '메시지 입력' })).not.toBeInTheDocument();
  });

  it('an old stored memo tab falls back to the notepad', async () => {
    localStorage.setItem('tarry.pc.notesTab', 'memo');
    await openNotes({ keepStorage: true });
    expect(screen.getByRole('tab', { name: '메모장' })).toHaveAttribute('aria-selected', 'true');
    localStorage.removeItem('tarry.pc.notesTab');
  });

  it('arrow keys, Home and End switch tabs, and the choice is remembered', async () => {
    const { user, unmount } = await openNotes();
    const notepad = screen.getByRole('tab', { name: '메모장' });
    notepad.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: '저장소' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '저장소' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(screen.getByRole('tab', { name: '메모장' })).toHaveAttribute('aria-selected', 'true');
    // the notepad may take focus for its editor, so put it back on the tab before the next key
    screen.getByRole('tab', { name: '메모장' }).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(screen.getByRole('tab', { name: '저장소' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: '메모장' })).toHaveAttribute('aria-selected', 'true');
    screen.getByRole('tab', { name: '메모장' }).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(screen.getByRole('tab', { name: '저장소' })).toHaveAttribute('aria-selected', 'true');
    unmount();
    // a restart on the same device opens the notes on the storage tab
    renderApp({ route: '/chat', keepStorage: true });
    await screen.findByText('이번 주 계획 세우기');
    await user.click(screen.getByRole('button', { name: /보관소/ }));
    expect(await screen.findByRole('navigation', { name: '폴더 경로' })).toBeInTheDocument();
  });

  it('shows no offline banner on the storage tab', async () => {
    await openStorage({ mock: { core: 'offline' } });
    expect(screen.queryByText('PC가 오프라인이에요')).not.toBeInTheDocument();
  });
});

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

  it('entering folders shows their content; the breadcrumb goes back up', async () => {
    const { user } = await openStorage();
    await enter(user, '여행');
    const nav = screen.getByRole('navigation', { name: '폴더 경로' });
    expect(within(nav).getByRole('button', { name: '저장소' })).toBeInTheDocument();
    expect(within(nav).getByText('여행')).toHaveAttribute('aria-current', 'page');
    expect(folderNames()).toEqual(['도쿄 2026']);
    expect(fileNames()).toEqual([]);
    await enter(user, '도쿄 2026');
    expect(folderNames()).toEqual(['영수증']);
    expect(fileNames()).toEqual(['항공권.pdf', '숙소 사진.png']);
    await user.click(within(nav).getByRole('button', { name: '여행' }));
    expect(folderNames()).toEqual(['도쿄 2026']);
    await user.click(within(screen.getByRole('navigation', { name: '폴더 경로' })).getByRole('button', { name: '저장소' }));
    expect(folderNames()).toEqual(['문서', '사진', '여행']);
  });

  it('images with bytes show a thumbnail, other files and expired images show an icon', async () => {
    const { user, container } = await openStorage();
    await enter(user, '사진');
    await waitFor(() => expect(container.querySelectorAll('.storage-thumb img')).toHaveLength(3));
    await user.click(within(screen.getByRole('navigation', { name: '폴더 경로' })).getByRole('button', { name: '저장소' }));
    // a pdf never gets an img
    expect(tile('계약서 초안.pdf').querySelector('img')).toBeNull();
  });

  it('opening a file the app cannot show saves nothing until Download is pressed in the dialog; an expired file says so and fetches nothing', async () => {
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
    fetchAttachment.mockClear();
    await enter(user, '여행', '도쿄 2026');
    await user.click(screen.getByRole('button', { name: '항공권.pdf 열기' }));
    // this PC is the Core PC and has no copy: nobody can bring the file back
    expect(await screen.findByText('이 PC에 사본이 없어서 다시 받을 수 없어요')).toBeInTheDocument();
    expect(fetchAttachment).not.toHaveBeenCalled();
    expect(tile('항공권.pdf')).toHaveTextContent('만료됨');
  });

  it('on a PC that is not the Core PC, an expired file is asked back from the Core PC, once', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'elsewhere' });
    const requestRestore = vi.spyOn(client.storage, 'requestRestore');
    const { user } = await openStorage({ client });
    await enter(user, '여행', '도쿄 2026');
    await user.click(screen.getByRole('button', { name: '항공권.pdf 열기' }));
    expect(await screen.findByText(/Core PC에서 파일을 다시 가져오고 있어요/)).toBeInTheDocument();
    expect(requestRestore).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(client.storage.getSnapshot().files.find((f) => f.file_name === '항공권.pdf')?.restore_requested_at).toBeTruthy());
    // already asked: a second click only says so again
    await user.click(screen.getByRole('button', { name: '항공권.pdf 열기' }));
    expect(requestRestore).toHaveBeenCalledTimes(1);
  });

  it('the help button explains how files come back after 48 hours', async () => {
    const { user } = await openStorage();
    await user.click(screen.getByRole('button', { name: '저장소 안내' }));
    const dialog = await screen.findByRole('dialog', { name: '저장소는 이렇게 동작해요' });
    expect(within(dialog).getByText(/Core PC에 파일이 남아 있는 한 언제든 다시 받을 수 있어요/)).toBeInTheDocument();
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
    const pane = screen.getByRole('region', { name: '보관소' });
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
    const pane = screen.getByRole('region', { name: '보관소' });
    fireEvent.drop(pane, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'x.txt')] } });
    expect(upload).not.toHaveBeenCalled();
    // opening still works
    const onDownload = vi.spyOn(client.chat, 'fetchAttachment');
    await user.click(screen.getByRole('button', { name: 'new.pdf 열기' }));
    await waitFor(() => expect(onDownload).toHaveBeenCalled());
    // and it is never offered as a place to move a storage file
    await user.click(within(nav).getByRole('button', { name: '저장소' }));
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

  it('moving a memo item files the existing upload and it leaves the built-in folder; deleting the entry brings it back', async () => {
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
    // deleting the entry puts the attachment back in the built-in folder
    await client.storage.deleteFile(entry.id);
    await user.click(within(screen.getByRole('navigation', { name: '폴더 경로' })).getByRole('button', { name: '저장소' }));
    await user.click(await screen.findByRole('button', { name: '메모에 올린 파일 폴더 열기' }));
    expect(fileNames()).toEqual(['old.pdf']);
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
    await user.click(within(nav).getByRole('button', { name: '저장소' }));
    fireEvent.dragStart(tile('가계부.xlsx'), { dataTransfer: dt() });
    const root = within(screen.getByRole('navigation', { name: '폴더 경로' })).getByText('저장소').closest('li') as HTMLElement;
    fireEvent.drop(root, { dataTransfer: dt() });
    expect(moveFile).not.toHaveBeenCalled();
  });

  it('an internal drag does not show the upload overlay or upload anything', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const upload = vi.spyOn(client.storage, 'upload');
    await openStorage({ client });
    const pane = screen.getByRole('region', { name: '보관소' });
    fireEvent.dragStart(tile('가계부.xlsx'), { dataTransfer: dt() });
    fireEvent.dragEnter(pane, { dataTransfer: dt() });
    fireEvent.dragOver(pane, { dataTransfer: dt() });
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
    fireEvent.drop(pane, { dataTransfer: dt() });
    expect(upload).not.toHaveBeenCalled();
  });

  it('dropping on a breadcrumb part moves the file to that folder, and on 저장소 to the top level', async () => {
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
    fireEvent.drop(within(nav()).getByRole('button', { name: '저장소' }).closest('li') as HTMLElement, { dataTransfer: dt() });
    await waitFor(() => expect(moveFile).toHaveBeenCalledWith(hotel.id, null));
  });

  it('a memo item dropped on a folder (or the 저장소 crumb) files the existing upload; the built-in folder is no drop target', async () => {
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
    fireEvent.drop(within(screen.getByRole('navigation', { name: '폴더 경로' })).getByRole('button', { name: '저장소' }).closest('li') as HTMLElement, { dataTransfer: dt() });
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

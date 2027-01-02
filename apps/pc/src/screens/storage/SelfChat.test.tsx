import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAttachmentCache } from '../../lib/attachmentLocal';
import { createMockClient } from '../../data/mock/client';
import { renderWithProviders, type RenderAppOptions } from '../../test/render';
import { StorageScreen } from './StorageScreen';

const WIDTH = window.innerWidth;
const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });

beforeEach(() => {
  resetAttachmentCache();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:thumb'), revokeObjectURL: vi.fn() }));
  localStorage.clear();
  setWidth(1200);
});
afterEach(() => setWidth(WIDTH));

const render = (opts: Omit<RenderAppOptions, 'route'> = {}) => renderWithProviders(<StorageScreen />, opts);
const chat = () => screen.getByRole('region', { name: '나와의 채팅' });
const box = () => within(chat()).findByPlaceholderText('나에게 메모 남기기');
const tree = () => within(screen.getByRole('navigation', { name: '폴더 목록' }));
const files = (...names: string[]) => ({ dataTransfer: { types: ['Files'], files: names.map((n) => new File(['x'], n)) } });

describe('나와의 채팅', () => {
  it('sends a note and shows it, with AI off', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    const send = vi.spyOn(client.chat, 'send');
    const { user } = render({ client });
    await user.type(await box(), '우유 사기{Enter}');
    expect(await within(chat()).findByText('우유 사기')).toBeInTheDocument();
    expect(send).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ text: '우유 사기', engine: null }));
    const notes = client.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    expect(client.chat.messages(notes.id).getSnapshot().messages.map((m) => m.role)).toEqual(['user']);
  });

  it('an empty chat says 나에게 남기는 메모', async () => {
    render({ mock: { demo: false } });
    expect(await within(chat()).findByText('나에게 남기는 메모')).toBeInTheDocument();
  });

  it('a failed send says so', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    vi.spyOn(client.chat, 'send').mockRejectedValue(new Error('offline'));
    const { user } = render({ client });
    await user.type(await box(), 'x{Enter}');
    expect(await screen.findByText(/offline/)).toBeInTheDocument();
  });

  it('attaching a file in the chat lists it in the 개인 메모 folder, and it can be moved to 여행', async () => {
    const { user, client } = render();
    await box();
    await user.upload(within(chat()).getByTestId('attach-input'), new File(['1'], 'memo.pdf', { type: 'application/pdf' }));
    await user.click(within(chat()).getByRole('button', { name: '보내기' }));
    await waitFor(() => expect(client.storage.getSnapshot().files.some((f) => f.file_name === 'memo.pdf')).toBe(true));
    await user.click(tree().getByRole('button', { name: '개인 메모' }));
    const list = () => within(screen.getByRole('list', { name: '파일과 폴더' }));
    const tile = (await waitFor(() => list().getByRole('button', { name: 'memo.pdf 열기' }))).closest('li')!;
    await user.click(within(tile).getByRole('button', { name: 'memo.pdf 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '폴더로 이동' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '여행' }));
    expect(await screen.findByText('memo.pdf을(를) 옮겼어요')).toBeInTheDocument();
    await user.click(tree().getByRole('button', { name: '여행' }));
    expect(list().getByRole('button', { name: 'memo.pdf 열기' })).toBeInTheDocument();
    // the chat keeps showing it: only its place in storage changed
    expect(within(chat()).getByRole('button', { name: 'memo.pdf 열기' })).toBeInTheDocument();
  });

  it('deletes a message', async () => {
    const { user } = render({ mock: { demo: false } });
    await user.type(await box(), '지울 메모{Enter}');
    await within(chat()).findByText('지울 메모');
    await user.click(within(chat()).getByRole('button', { name: '메모 삭제' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(within(chat()).queryByText('지울 메모')).not.toBeInTheDocument());
  });

  it('moves a file out of its note into storage', async () => {
    const { user, client } = render({ mock: { demo: false } });
    const hide = vi.spyOn(client.chat, 'hideAttachment');
    await box();
    await user.upload(within(chat()).getByTestId('attach-input'), new File(['1'], 'a.pdf'));
    await user.click(within(chat()).getByRole('button', { name: '보내기' }));
    await user.click(await within(chat()).findByRole('button', { name: 'a.pdf 채팅방에서 숨기기' }));
    await waitFor(() => expect(hide).toHaveBeenCalled());
    await waitFor(() => expect(within(chat()).queryByRole('button', { name: 'a.pdf 열기' })).not.toBeInTheDocument());
    expect(client.storage.getSnapshot().files.some((f) => f.file_name === 'a.pdf')).toBe(true);
  });

  it('collapses from its header, remembers it, and expands again', async () => {
    const first = render();
    await box();
    await first.user.click(screen.getByRole('button', { name: '나와의 채팅 접기' }));
    expect(screen.queryByRole('region', { name: '나와의 채팅' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '나와의 채팅 펼치기' })).toHaveFocus();
    first.unmount();
    const { user } = render();
    await user.click(screen.getByRole('button', { name: '나와의 채팅 펼치기' }));
    expect(await box()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '나와의 채팅 접기' })).toHaveFocus();
  });

  it('keeps the draft while collapsed', async () => {
    const { user } = render();
    await user.type(await box(), '쓰다 만 메모');
    await user.click(screen.getByRole('button', { name: '나와의 채팅 접기' }));
    await user.click(screen.getByRole('button', { name: '나와의 채팅 펼치기' }));
    expect(await box()).toHaveValue('쓰다 만 메모');
  });

  it('starts collapsed below 1000px whatever was saved, and open at 1200', async () => {
    localStorage.setItem('tarry.pc.selfChatCollapsed', '0');
    setWidth(999);
    const narrow = render();
    await screen.findByRole('navigation', { name: '폴더 목록' });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '나와의 채팅 펼치기' })).toBeInTheDocument();
    narrow.unmount();
    setWidth(1200);
    render();
    expect(await box()).toBeInTheDocument();
  });

  it('a file dropped on the chat goes to the message box, not to the folder', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    const upload = vi.spyOn(client.storage, 'upload');
    render({ client });
    await box();
    fireEvent.dragEnter(chat(), files('drop.txt'));
    // only the chat column is covered
    const overlay = screen.getByTestId('drop-overlay');
    expect(chat()).toContainElement(overlay);
    expect(screen.getAllByTestId('drop-overlay')).toHaveLength(1);
    fireEvent.drop(chat(), files('drop.txt'));
    expect(await within(chat()).findByRole('button', { name: /drop\.txt/ })).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  });

  it('a file dropped on the files column uploads there, not to the message box', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    const upload = vi.spyOn(client.storage, 'upload');
    const attach = vi.spyOn(client.chat, 'uploadAttachment');
    render({ client });
    await box();
    const column = document.querySelector('.storage') as HTMLElement;
    await waitFor(() => expect(tree().getByRole('button', { name: '개인 메모' })).toHaveAttribute('aria-current', 'true'));
    fireEvent.dragEnter(column, files('f.txt'));
    expect(column).toContainElement(screen.getByTestId('drop-overlay'));
    await act(async () => void fireEvent.drop(column, files('f.txt')));
    const folder = client.storage.getSnapshot().folders.find((f) => f.name === '개인 메모')!;
    await waitFor(() => expect(upload).toHaveBeenCalledWith(expect.objectContaining({ name: 'f.txt' }), folder.id, expect.any(Function), expect.any(AbortSignal)));
    expect(attach).not.toHaveBeenCalled();
  });

  it('a file dropped on the tree does nothing and does not open in the webview', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    const upload = vi.spyOn(client.storage, 'upload');
    const attach = vi.spyOn(client.chat, 'uploadAttachment');
    render({ client });
    await box();
    const nav = screen.getByRole('navigation', { name: '폴더 목록' });
    fireEvent.dragEnter(nav, files('t.txt'));
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
    // fireEvent returns false when the default (opening the file) was prevented
    expect(fireEvent.dragOver(nav, files('t.txt'))).toBe(false);
    expect(fireEvent.drop(nav, files('t.txt'))).toBe(false);
    expect(upload).not.toHaveBeenCalled();
    expect(attach).not.toHaveBeenCalled();
  });
});

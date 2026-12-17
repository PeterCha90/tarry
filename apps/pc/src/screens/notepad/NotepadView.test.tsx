import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, type RenderAppOptions } from '../../test/render';
import { createBrowserNative } from '../../native/bridge';
import { AUTOSAVE_MS } from './NotePane';

// The real editor is tested in @tarry/notepad-editor and needs a layout engine; here it is a plain textarea that
// reports its text through onChange, which is all the notepad view depends on.
const tools = vi.hoisted(() => ({ run: vi.fn(), addImages: vi.fn(), tell: (_: unknown) => {} }));
vi.mock('@tarry/notepad-editor', async (actual) => ({
  ...(await actual<typeof import('@tarry/notepad-editor')>()),
  NotepadEditor: ({ ref, pageGuides, onState, value, onChange, placeholder, autoFocus }: { ref?: { current: unknown }; pageGuides?: { labels: { page: string } } | null; onState?: (s: unknown) => void; value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) => {
    if (ref) ref.current = tools;
    tools.tell = onState ?? tools.tell;
    return <textarea aria-label="메모 편집기" data-pages={pageGuides?.labels.page} placeholder={placeholder} autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} />;
  },
}));
vi.mock('@tarry/notepad-editor/styles.css', () => ({}));

afterEach(() => vi.useRealTimers());

async function openNotepad(opts: RenderAppOptions = {}, list = true) {
  const r = renderApp({ route: '/chat', ...opts });
  await r.user.click(await screen.findByRole('button', { name: /보관소/ }));
  await screen.findByRole('region', { name: '보관소' });
  await r.user.click(screen.getByRole('tab', { name: '메모장' }));
  if (list) await screen.findByRole('list', { name: '메모 목록' });
  return r;
}

const rows = () => within(screen.getByRole('list', { name: '메모 목록' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
const editor = () => screen.findByRole('textbox', { name: '메모 편집기' }) as Promise<HTMLTextAreaElement>;
const type = (el: HTMLElement, v: string) => fireEvent.change(el, { target: { value: v } });
const heads = (c: ReturnType<typeof renderApp>['client']) => c.notepad.getSnapshot().notes;

describe('메모장 tab', () => {
  it('is the first tab in 보관소 only and opens by default; the chosen tab is remembered across a restart', async () => {
    const { user, unmount } = renderApp({ route: '/chat' });
    await screen.findByText('이번 주 계획 세우기');
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /보관소/ }));
    const tabs = within(await screen.findByRole('tablist', { name: '보관소 보기' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['메모장', '저장소']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('list', { name: '메모 목록' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '메시지 입력' })).not.toBeInTheDocument();
    await user.click(tabs[1]!);
    unmount();
    renderApp({ route: '/chat', keepStorage: true });
    await screen.findByText('이번 주 계획 세우기');
    await user.click(screen.getByRole('button', { name: /보관소/ }));
    expect(await screen.findByRole('tab', { name: '저장소' })).toHaveAttribute('aria-selected', 'true');
  });

  it('lists the seeded notes with title and preview and opens the newest one', async () => {
    await openNotepad();
    expect(rows()).toEqual(['이번 주 계획', '장 볼 것', '오늘 읽은 글에서 기억하고 싶은 문장']);
    const first = screen.getByRole('button', { name: '이번 주 계획' });
    expect(first).toHaveAttribute('aria-current', 'true');
    expect(within(first).getByText(/기획안 초안 마무리하기/)).toBeInTheDocument();
    expect((await editor()).value).toContain('# 이번 주 계획');
    expect(screen.getByText('저장됨')).toBeInTheDocument();
  });

  it('remembers the last opened note and falls back to the newest when it is gone', async () => {
    const first = await openNotepad();
    await first.user.click(screen.getByRole('button', { name: '장 볼 것' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '장 볼 것' })).toHaveAttribute('aria-current', 'true'));
    first.unmount();
    const second = renderApp({ route: '/chat', keepStorage: true });
    await second.user.click(await screen.findByRole('button', { name: /보관소/ }));
    expect(await screen.findByRole('button', { name: '장 볼 것' })).toHaveAttribute('aria-current', 'true');
    second.unmount();
    localStorage.setItem('tarry.pc.notepadNote', 'no-such-note');
    const third = renderApp({ route: '/chat', keepStorage: true });
    await third.user.click(await screen.findByRole('button', { name: /보관소/ }));
    expect(await screen.findByRole('button', { name: '이번 주 계획' })).toHaveAttribute('aria-current', 'true');
  });

  it('shows an empty state without notes; 새 메모 creates one, opens it and focuses the editor', async () => {
    const { user, client } = await openNotepad({ mock: { demo: false } }, false);
    expect(await screen.findByText('아직 메모가 없어요')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '새 메모' }));
    const ed = await editor();
    expect(ed.value).toBe('');
    await waitFor(() => expect(ed).toHaveFocus());
    expect(rows()).toEqual(['제목 없는 메모']);
    expect(heads(client)).toHaveLength(1);
  });

  it('new note while a note is open adds it at the top', async () => {
    const { user, client } = await openNotepad();
    await user.click(screen.getByRole('button', { name: '새 메모' }));
    await waitFor(() => expect(rows()[0]).toBe('제목 없는 메모'));
    expect(heads(client)).toHaveLength(4);
    expect(((await editor()).value)).toBe('');
  });

  it('saves after the debounce, and the row follows the typed text', async () => {
    const { client } = await openNotepad();
    const ed = await editor();
    const id = heads(client)[1]!.id;
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '장 볼 것' })));
    const ed2 = await editor();
    await waitFor(() => expect(ed2.value).toContain('# 장 볼 것'));
    vi.useFakeTimers();
    type(ed2, '# 장 볼 것 (수정)\n\n- 우유');
    expect(screen.getByText('저장 중…')).toBeInTheDocument();
    // the row shows the typed title before anything is saved
    expect(screen.getByRole('button', { name: '장 볼 것 (수정)' })).toBeInTheDocument();
    await act(async () => void vi.advanceTimersByTime(AUTOSAVE_MS - 1));
    expect((await client.notepad.note(id).getSnapshot()).note?.content).toContain('- 달걀 한 판');
    await act(async () => void vi.advanceTimersByTime(1));
    expect(client.notepad.note(id).getSnapshot().note?.content).toBe('# 장 볼 것 (수정)\n\n- 우유');
    expect(screen.getByText('저장됨')).toBeInTheDocument();
    // saved: the note moved to the top of the list
    expect(rows()[0]).toBe('장 볼 것 (수정)');
    void ed;
  });

  it('flushes at once when another note is opened', async () => {
    const { client } = await openNotepad();
    const id = heads(client)[0]!.id;
    const ed = await editor();
    vi.useFakeTimers();
    type(ed, '바꾼 내용');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '장 볼 것' })));
    await act(async () => void (await Promise.resolve()));
    expect(client.notepad.note(id).getSnapshot().note?.content).toBe('바꾼 내용');
  });

  it('flushes on window blur', async () => {
    const { client } = await openNotepad();
    const id = heads(client)[0]!.id;
    const ed = await editor();
    vi.useFakeTimers();
    type(ed, '블러 전에 쓴 글');
    await act(async () => void window.dispatchEvent(new Event('blur')));
    expect(client.notepad.note(id).getSnapshot().note?.content).toBe('블러 전에 쓴 글');
  });

  it('never runs two updates of a note at once: later edits queue one follow-up', async () => {
    const { client } = await openNotepad();
    const real = client.notepad.update.bind(client.notepad);
    const gates: Array<() => void> = [];
    const spy = vi.spyOn(client.notepad, 'update').mockImplementation((id, content) => new Promise((resolve, reject) => gates.push(() => real(id, content).then(resolve, reject))));
    const id = heads(client)[0]!.id;
    const ed = await editor();
    vi.useFakeTimers();
    type(ed, 'one');
    await act(async () => void vi.advanceTimersByTime(AUTOSAVE_MS));
    type(ed, 'one two');
    await act(async () => void vi.advanceTimersByTime(AUTOSAVE_MS));
    type(ed, 'one two three');
    await act(async () => void vi.advanceTimersByTime(AUTOSAVE_MS));
    expect(spy).toHaveBeenCalledTimes(1);
    await act(async () => gates.shift()!());
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenLastCalledWith(id, 'one two three');
    await act(async () => gates.shift()!());
    expect(client.notepad.note(id).getSnapshot().note?.content).toBe('one two three');
    expect(screen.getByText('저장됨')).toBeInTheDocument();
  });

  it('shows the failure, keeps the text and saves again on 다시 시도', async () => {
    const { client } = await openNotepad();
    const real = client.notepad.update.bind(client.notepad);
    const spy = vi.spyOn(client.notepad, 'update').mockRejectedValueOnce(new Error('메모가 너무 길어요'));
    const ed = await editor();
    vi.useFakeTimers();
    type(ed, '길게 쓴 글');
    await act(async () => void vi.advanceTimersByTime(AUTOSAVE_MS));
    expect(screen.getByText('저장하지 못했어요')).toBeInTheDocument();
    expect(screen.getByText('메모가 너무 길어요')).toBeInTheDocument();
    expect(ed.value).toBe('길게 쓴 글');
    spy.mockImplementation(real);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '다시 시도' })));
    expect(screen.getByText('저장됨')).toBeInTheDocument();
    expect(client.notepad.note(heads(client)[0]!.id).getSnapshot().note?.content).toBe('길게 쓴 글');
  });

  it('drops an empty note when you switch to another note', async () => {
    const { user, client } = await openNotepad();
    await user.click(screen.getByRole('button', { name: '새 메모' }));
    await waitFor(() => expect(heads(client)).toHaveLength(4));
    await editor();
    await user.click(screen.getByRole('button', { name: '장 볼 것' }));
    await waitFor(() => expect(heads(client)).toHaveLength(3));
    expect(rows()).not.toContain('제목 없는 메모');
  });

  it('drops an empty note when you switch tabs, but keeps one with text', async () => {
    const { user, client } = await openNotepad();
    await user.click(screen.getByRole('button', { name: '새 메모' }));
    await waitFor(() => expect(heads(client)).toHaveLength(4));
    await user.click(screen.getByRole('tab', { name: '저장소' }));
    await waitFor(() => expect(heads(client)).toHaveLength(3));
    await user.click(screen.getByRole('tab', { name: '메모장' }));
    await user.click(await screen.findByRole('button', { name: '새 메모' }));
    type(await editor(), '남길 글');
    await user.click(screen.getByRole('tab', { name: '저장소' }));
    await waitFor(() => expect(heads(client)[0]!.head).toBe('남길 글'));
    expect(heads(client)).toHaveLength(4);
  });

  it('folds the list away and brings it back; the folded note still offers 새 메모, and the choice is remembered', async () => {
    const { user, client, unmount } = await openNotepad();
    await editor();
    await user.click(screen.getByRole('button', { name: '메모 목록 접기' }));
    expect(screen.queryByRole('list', { name: '메모 목록' })).not.toBeInTheDocument();
    expect(await editor()).toBeInTheDocument();
    // one 새 메모 button, now in the note's bar
    await user.click(screen.getByRole('button', { name: '새 메모' }));
    await waitFor(() => expect(heads(client)).toHaveLength(4));
    unmount();

    const again = await openNotepad({ keepStorage: true }, false);
    await editor();
    expect(screen.queryByRole('list', { name: '메모 목록' })).not.toBeInTheDocument();
    await again.user.click(screen.getByRole('button', { name: '메모 목록 펼치기' }));
    expect(screen.getByRole('list', { name: '메모 목록' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '새 메모' })).toHaveLength(1);
  });

  it('does not pile up a second empty note when 새 메모 is pressed on an empty one', async () => {
    const { user, client } = await openNotepad();
    await user.click(screen.getByRole('button', { name: '새 메모' }));
    await waitFor(() => expect(heads(client)).toHaveLength(4));
    await editor();
    await user.click(screen.getByRole('button', { name: '새 메모' }));
    expect(heads(client)).toHaveLength(4);
  });

  it('deletes the open note after a confirm and opens the next one', async () => {
    const { user, client } = await openNotepad();
    await user.click(screen.getByRole('button', { name: '메모 지우기' }));
    expect(await screen.findByText('이 메모를 지울까요?')).toBeInTheDocument();
    expect(screen.getByText('지우면 되돌릴 수 없어요.')).toBeInTheDocument();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '메모 지우기' }));
    await waitFor(() => expect(heads(client)).toHaveLength(2));
    expect(rows()).toEqual(['장 볼 것', '오늘 읽은 글에서 기억하고 싶은 문장']);
    expect(await screen.findByRole('button', { name: '장 볼 것' })).toHaveAttribute('aria-current', 'true');
  });

  it('closes a note deleted on another device, opens the newest left and says so', async () => {
    const { client } = await openNotepad();
    const id = heads(client)[0]!.id;
    await editor();
    act(() => client.mockControls!.deleteNotepadElsewhere(id));
    expect(await screen.findByText('다른 기기에서 지운 메모예요')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '장 볼 것' })).toHaveAttribute('aria-current', 'true');
    expect(rows()).not.toContain('이번 주 계획');
  });

  it('closes the note when a save finds it deleted elsewhere', async () => {
    const { client } = await openNotepad();
    const id = heads(client)[0]!.id;
    const ed = await editor();
    vi.useFakeTimers();
    // the update fails before the push event arrives
    vi.spyOn(client.notepad, 'update').mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'note_not_found' }));
    type(ed, '쓰는 중');
    await act(async () => void vi.advanceTimersByTime(AUTOSAVE_MS));
    expect(screen.getByText('다른 기기에서 지운 메모예요')).toBeInTheDocument();
    void id;
  });

  it('shows a change from another device when there are no local edits', async () => {
    const { client } = await openNotepad();
    const id = heads(client)[0]!.id;
    const ed = await editor();
    act(() => client.mockControls!.editNotepadElsewhere(id, '# 폰에서 고침'));
    await waitFor(() => expect(ed.value).toBe('# 폰에서 고침'));
    expect(screen.getByText('저장됨')).toBeInTheDocument();
  });

  it('keeps the local text when another device changed the note while you have unsaved edits', async () => {
    const { client } = await openNotepad();
    const id = heads(client)[0]!.id;
    const ed = await editor();
    vi.useFakeTimers();
    type(ed, '내가 쓰는 중');
    act(() => client.mockControls!.editNotepadElsewhere(id, '# 폰에서 고침'));
    expect(ed.value).toBe('내가 쓰는 중');
    await act(async () => void vi.advanceTimersByTime(AUTOSAVE_MS));
    // the local text is saved and wins
    expect(client.notepad.note(id).getSnapshot().note?.content).toBe('내가 쓰는 중');
    expect(ed.value).toBe('내가 쓰는 중');
  });
});

describe('메모장 as a file', () => {
  it('saves the open note, unsaved typing included, as a .md file in Downloads and says so', async () => {
    const saveDownload = vi.fn(async (_name: string, _bytes: Uint8Array) => '/Users/me/Downloads/Tarry/x.md');
    const revealDownload = vi.fn(async () => undefined);
    const { user } = await openNotepad({ native: { ...createBrowserNative(), saveDownload, revealDownload } });
    type(await editor(), '# 회의 메모\n\n결정 사항');
    await user.click(screen.getByRole('button', { name: '파일로 받기' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Markdown (.md)' }));
    await waitFor(() => expect(saveDownload).toHaveBeenCalledTimes(1));
    const [name, bytes] = saveDownload.mock.calls[0]!;
    expect(name).toBe('회의 메모.md');
    expect(new TextDecoder().decode(bytes)).toBe('# 회의 메모\n\n결정 사항\n');
    expect(await screen.findByText('회의 메모.md 저장됨 · Downloads/Tarry')).toBeInTheDocument();
    await waitFor(() => expect(revealDownload).toHaveBeenCalledWith('/Users/me/Downloads/Tarry/x.md'));
  });

  it('saves the open note as a PDF: the page as it looks, under the note\'s title', async () => {
    const savePdf = vi.fn(async (_name: string, _html: string) => '/Users/me/Downloads/Tarry/x.pdf');
    const revealDownload = vi.fn(async () => undefined);
    const { user } = await openNotepad({ native: { ...createBrowserNative(), savePdf, revealDownload } });
    type(await editor(), '# 회의 메모\n\n결정 사항');
    await user.click(screen.getByRole('button', { name: '파일로 받기' }));
    await user.click(await screen.findByRole('menuitem', { name: 'PDF (A4)' }));
    await waitFor(() => expect(savePdf).toHaveBeenCalledTimes(1));
    const [name, html] = savePdf.mock.calls[0]!;
    expect(name).toBe('회의 메모.pdf');
    expect(html).toContain('결정 사항');
    expect(await screen.findByText('회의 메모.pdf 저장됨 · Downloads/Tarry')).toBeInTheDocument();
    await waitFor(() => expect(revealDownload).toHaveBeenCalledWith('/Users/me/Downloads/Tarry/x.pdf'));
  });

  it('shows the page cuts of the PDF on request, and remembers it for the next note', async () => {
    const { user } = await openNotepad();
    expect(await editor()).not.toHaveAttribute('data-pages');
    const button = screen.getByRole('button', { name: 'PDF 쪽 나눔 보기' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await user.click(button);
    expect(await editor()).toHaveAttribute('data-pages', '{n}쪽');
    await user.click(screen.getByRole('button', { name: '장 볼 것' }));
    await waitFor(async () => expect((await editor()).value).toContain('우유'));
    expect(await editor()).toHaveAttribute('data-pages', '{n}쪽');
    await user.click(screen.getByRole('button', { name: 'PDF 쪽 나눔 보기' }));
    expect(await editor()).not.toHaveAttribute('data-pages');
  });

  it('has nothing to save for an empty note', async () => {
    await openNotepad();
    type(await editor(), '');
    expect(screen.getByRole('button', { name: '파일로 받기' })).toBeDisabled();
  });
});

describe('small chat next to a note', () => {
  const input = () => screen.findByRole('textbox', { name: '메시지 입력' });

  it('opens over the note, sends with the open note to the newest chat, and Esc closes it', async () => {
    const { user, client } = await openNotepad();
    const send = vi.spyOn(client.chat, 'send');
    const open = screen.getByRole('button', { name: /에게 물어보기/ });
    await user.click(open);
    const panel = await screen.findByRole('dialog', { name: '작은 채팅' });
    const box = await input();
    await waitFor(() => expect(box).toHaveFocus());
    expect(panel).toContainElement(box);
    await user.type(box, '이 메모 요약해줘{Enter}');
    const note = heads(client)[0]!;
    const chat = client.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    await waitFor(() => expect(send).toHaveBeenCalledWith(chat.id, expect.objectContaining({ text: '이 메모 요약해줘', openNoteId: note.id })));
    expect((await editor()).value).toContain('# 이번 주 계획');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '작은 채팅' })).not.toBeInTheDocument();
    expect(open).toHaveFocus();
  });

  it('새 대화 starts another chat, and 채팅 화면에서 열기 goes to it', async () => {
    const { user, client } = await openNotepad();
    const count = client.chat.conversations.getSnapshot().length;
    await user.click(screen.getByRole('button', { name: /에게 물어보기/ }));
    const panel = await screen.findByRole('dialog', { name: '작은 채팅' });
    await input();
    await user.click(within(panel).getByRole('button', { name: '새 대화' }));
    expect(await within(panel.isConnected ? panel : await screen.findByRole('dialog', { name: '작은 채팅' })).findByText(/고쳐 달라고 해 보세요/)).toBeInTheDocument();
    expect(client.chat.conversations.getSnapshot()).toHaveLength(count + 1);
    await user.click(screen.getByRole('button', { name: '채팅 화면에서 열기' }));
    expect(await screen.findByText('무엇을 도와드릴까요?')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '메모장' })).not.toBeInTheDocument();
  });

  it('is there with no notes yet, and names no note', async () => {
    const { user, client } = await openNotepad({ mock: { demo: false } }, false);
    const send = vi.spyOn(client.chat, 'send');
    await user.click(await screen.findByRole('button', { name: /에게 물어보기/ }));
    await user.type(await input(), '안녕{Enter}');
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0]![1]).not.toHaveProperty('openNoteId');
  });
});

describe('메모장 도구', () => {
  it('passes each tool to the editor and shows what is on', async () => {
    const { user } = await openNotepad();
    const bar = within(await screen.findByRole('toolbar', { name: '글 꾸미기' }));
    await user.click(bar.getByRole('button', { name: '접기' }));
    expect(tools.run).toHaveBeenLastCalledWith('toggle', undefined);
    act(() => tools.tell({ active: ['bold'], highlight: null }));
    expect(bar.getByRole('button', { name: '굵게' })).toHaveAttribute('aria-pressed', 'true');
    expect(bar.getByRole('button', { name: '인용' })).toHaveAttribute('aria-pressed', 'false');
    // only where the list item can move
    await user.click(bar.getByRole('button', { name: '들여쓰기' }));
    expect(tools.run).toHaveBeenCalledTimes(1);
    act(() => tools.tell({ active: ['bulletList'], highlight: null, canIndent: true }));
    await user.click(bar.getByRole('button', { name: '들여쓰기' }));
    expect(tools.run).toHaveBeenLastCalledWith('indent', undefined);
    expect(bar.getByRole('button', { name: '내어쓰기' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('the highlighter remembers the colour picked in the palette, and can take it off', async () => {
    const { user } = await openNotepad();
    const bar = within(await screen.findByRole('toolbar', { name: '글 꾸미기' }));
    await user.click(bar.getByRole('button', { name: '형광펜 색' }));
    await user.click(bar.getByRole('button', { name: '초록' }));
    expect(tools.run).toHaveBeenLastCalledWith('highlight', 'green');
    expect(bar.queryByRole('button', { name: '초록' })).toBeNull();
    await user.click(bar.getByRole('button', { name: '형광펜' }));
    expect(tools.run).toHaveBeenLastCalledWith('highlight', 'green');
    act(() => tools.tell({ active: ['highlight'], highlight: 'green' }));
    await user.click(bar.getByRole('button', { name: '형광펜 색' }));
    await user.click(bar.getByRole('button', { name: '형광펜 지우기' }));
    expect(tools.run).toHaveBeenLastCalledWith('highlight', null);
    await user.click(bar.getByRole('button', { name: '형광펜 색' }));
    await user.keyboard('{Escape}');
    expect(bar.queryByRole('button', { name: '초록' })).toBeNull();
  });

  it('adds the pictures picked from the PC', async () => {
    const { user } = await openNotepad();
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    await user.upload(await screen.findByTestId('note-picture-input'), file);
    expect(tools.addImages).toHaveBeenCalledWith([file]);
  });
});

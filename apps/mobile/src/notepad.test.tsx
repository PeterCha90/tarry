import { Alert, AppState } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import ChatTab from '@/app/(tabs)/index';
import TabsLayout from '@/app/(tabs)/_layout';
import { appStateStore, setActiveConversation } from '@/state/app';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { setThemePref } from '@/theme';
import { AUTOSAVE_MS } from '@/features/notepad/useNoteSession';
import { renderScreen, webViewMock } from '@/test/utils';
import { sharePdf, shareTextFile } from '@/native/noteFiles';
import type { NotepadHead, NotepadNote, TarryPorts } from '@/data/ports';

jest.mock('@/native/noteFiles', () => ({ fileToDataUrl: jest.fn(async () => 'data:image/png;base64,AA'), shareTextFile: jest.fn(async () => undefined), sharePdf: jest.fn(async () => undefined), PRINT_ZOOM: 0.9375 }));

const notesIdOf = (ports: TarryPorts) => ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!.id;
const list = (ports: TarryPorts): NotepadHead[] => ports.notepad.state.getSnapshot().notes;
const noteWith = (ports: TarryPorts, text: string) => list(ports).find((n) => n.head.includes(text))!;
const stored = async (ports: TarryPorts, id: string): Promise<NotepadNote> => {
  const res = await ports.notepad.get(id);
  if (!res.ok || !res.value) throw new Error('note is gone');
  return res.value;
};

/** The notes conversation with the 메모장 tab open (it is the default one). */
async function openNotepad(prepare?: (ports: TarryPorts) => void) {
  const view = await renderScreen(<ChatTab />, {}, prepare);
  await act(async () => setActiveConversation(notesIdOf(view.ports)));
  await screen.findByTestId('notepad-view');
  return view;
}

/** Opens a seeded note and lets its page say it is ready. */
async function openNote(ports: TarryPorts, text: string) {
  const note = noteWith(ports, text);
  await fireEvent.press(await screen.findByTestId(`notepad-note-${note.id}`));
  await screen.findByTestId('notepad-note');
  await act(async () => webViewMock.post({ type: 'ready' }));
  return note;
}

/** Everything the app sent into the page, as bridge messages of one kind. */
const sentOf = (type: string) => webViewMock.sent.filter((m) => m.type === type);

/** The user types: the page reports the new text. */
const type = (content: string) => act(async () => webViewMock.post({ type: 'change', content }));

/** Lets time pass, and every promise that follows, the way a user waiting would. */
const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('the notepad tab', () => {
  it('is the first and default tab of 보관소, which has no memo tab', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    expect(await screen.findByTestId('composer-input')).toBeTruthy();
    expect(screen.queryByTestId('notes-tab-notepad')).toBeNull();

    await act(async () => setActiveConversation(notesIdOf(ports)));
    const tab = await screen.findByTestId('notes-tab-notepad');
    expect(tab.props.accessibilityRole).toBe('tab');
    // the tabs render in the order of their items
    const order = screen.getAllByRole('tab').map((n) => n.props.testID);
    expect(order).toEqual(['notes-tab-notepad', 'notes-tab-storage']);
    expect(screen.getByText('메모장')).toBeTruthy();

    // selected without a tap
    expect(await screen.findByTestId('notepad-view')).toBeTruthy();
    expect(screen.queryByTestId('composer-input')).toBeNull();
    expect(screen.queryByTestId('message-list')).toBeNull();
    expect(tab.props.accessibilityState).toEqual({ selected: true });

    await fireEvent.press(screen.getByTestId('notes-tab-storage'));
    expect(await screen.findByTestId('storage-view')).toBeTruthy();
    expect(screen.queryByTestId('notepad-view')).toBeNull();
    await fireEvent.press(screen.getByTestId('notes-tab-notepad'));
    expect(await screen.findByTestId('notepad-view')).toBeTruthy();
  });
});

describe('the note list', () => {
  it('lists the seeded notes newest first with a title, a preview and a date', async () => {
    const { ports } = await openNotepad();
    const rows = screen.getByTestId('notepad-list').props.data as NotepadHead[];
    expect(rows.map((r) => r.id)).toEqual(list(ports).map((n) => n.id));
    const shopping = noteWith(ports, '장보기');
    const row = screen.getByTestId(`notepad-note-${shopping.id}`);
    expect(row).toBeTruthy();
    expect(screen.getByText('이번 주 장보기')).toBeTruthy();
    expect(screen.getByText('우유 달걀 한 판')).toBeTruthy();
    expect(screen.getByText('제주 여행 준비')).toBeTruthy();
    expect(screen.getByText('회의 전에 물어볼 것')).toBeTruthy();
  });

  it('shows an empty state when there are no notes, and still offers a new one', async () => {
    const { ports } = await openNotepad();
    for (const n of list(ports)) await act(async () => void (await ports.notepad.remove(n.id)));
    expect(await screen.findByText('아직 메모가 없어요')).toBeTruthy();
    expect(screen.getByTestId('notepad-new')).toBeTruthy();
  });

  it('a note with no text is called 제목 없는 메모', async () => {
    const { ports } = await openNotepad();
    await act(async () => void (await ports.notepad.create('')));
    expect(await screen.findByText('제목 없는 메모')).toBeTruthy();
  });
});

describe('opening a note', () => {
  it('새 메모 creates a note and opens it in place of the list', async () => {
    const { ports } = await openNotepad();
    expect(list(ports)).toHaveLength(3);
    await fireEvent.press(screen.getByTestId('notepad-new'));
    expect(await screen.findByTestId('notepad-note')).toBeTruthy();
    expect(screen.queryByTestId('notepad-list')).toBeNull();
    expect(list(ports)).toHaveLength(4);
    expect(screen.getByTestId('notepad-webview')).toBeTruthy();
  });

  it('sends init with the note, the placeholder and the theme once the page is ready; not before', async () => {
    const { ports } = await openNotepad();
    const note = noteWith(ports, '제주');
    await fireEvent.press(screen.getByTestId(`notepad-note-${note.id}`));
    await screen.findByTestId('notepad-note');
    expect(webViewMock.sent).toEqual([]);
    expect(screen.getByTestId('notepad-loading')).toBeTruthy();

    await act(async () => webViewMock.post({ type: 'ready' }));
    expect(screen.queryByTestId('notepad-loading')).toBeNull();
    const init = sentOf('init')[0]!;
    expect(init.content).toBe((await stored(ports, note.id)).content);
    expect(init.editable).toBe(true);
    expect(init.placeholder).toBe('여기에 적어 보세요. "# "는 제목, "- "는 목록, "[] "는 체크박스, "> "는 접기가 돼요.');
    expect(init.theme).toMatchObject({ text: expect.any(String), accent: expect.any(String), fontSize: 15 });
    // a note that has text does not grab the keyboard
    expect(sentOf('focus')).toEqual([]);
  });

  it('a new empty note gets the caret without another tap', async () => {
    await openNotepad();
    await fireEvent.press(screen.getByTestId('notepad-new'));
    await screen.findByTestId('notepad-note');
    await act(async () => webViewMock.post({ type: 'ready' }));
    expect(webViewMock.sent.map((m) => m.type)).toEqual(['init', 'focus']);
  });

  it('sends the new colours when the app theme changes, and not before the page is ready', async () => {
    await openNotepad();
    await fireEvent.press(screen.getByTestId('notepad-new'));
    await screen.findByTestId('notepad-note');
    await act(async () => setThemePref('dark'));
    expect(webViewMock.sent).toEqual([]);
    await act(async () => webViewMock.post({ type: 'ready' }));
    const dark = sentOf('init')[0]!.theme as { text: string };
    await act(async () => setThemePref('light'));
    const [theme] = sentOf('theme');
    expect(theme!.theme).toMatchObject({ text: expect.any(String) });
    expect((theme!.theme as { text: string }).text).not.toBe(dark.text);
    await act(async () => setThemePref('system'));
  });

  it('keeps every link in the page: only the first document may load', async () => {
    await openNotepad();
    await fireEvent.press(screen.getByTestId('notepad-new'));
    await screen.findByTestId('notepad-note');
    const should = webViewMock.props.onShouldStartLoadWithRequest as (r: { url: string }) => boolean;
    expect(should({ url: 'about:blank' })).toBe(true);
    expect(should({ url: 'https://example.com/' })).toBe(false);
    expect(should({ url: 'tel:0100000000' })).toBe(false);
    expect(webViewMock.props.originWhitelist).toEqual(['*']);
    expect(webViewMock.props.dataDetectorTypes).toBe('none');
    expect(webViewMock.props.allowsLinkPreview).toBe(false);
  });
});

describe('saving', () => {
  it('saves a change after the pause, shows the state and puts the note first in the list', async () => {
    jest.useFakeTimers();
    const { ports } = await openNotepad();
    const note = await openNote(ports, '회의');
    expect(screen.getByTestId('notepad-save-state').props.children).toBe('저장됨');

    await type('# 회의록\n\n정리');
    expect(screen.getByTestId('notepad-save-state').props.children).toBe('저장 중…');
    await wait(AUTOSAVE_MS - 1);
    expect((await stored(ports, note.id)).content).not.toBe('# 회의록\n\n정리');
    await wait(1);
    expect((await stored(ports, note.id)).content).toBe('# 회의록\n\n정리');
    expect(screen.getByTestId('notepad-save-state').props.children).toBe('저장됨');
    expect(list(ports)[0]!.id).toBe(note.id);
  });

  it('saves only the last of several quick changes', async () => {
    jest.useFakeTimers();
    const update = jest.fn(async (): Promise<never> => new Promise(() => undefined));
    const { ports } = await openNotepad((p) => {
      p.notepad.update = update;
    });
    const note = await openNote(ports, '회의');
    await type('a');
    await wait(500);
    await type('ab');
    await wait(500);
    expect(update).not.toHaveBeenCalled();
    await wait(300);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(note.id, 'ab');
  });

  it('flushes at once on back, and the list shows the new title', async () => {
    const { ports } = await openNotepad();
    const note = await openNote(ports, '회의');
    await type('# 새 제목\n\n본문');
    await fireEvent.press(screen.getByTestId('notepad-back'));
    expect(await screen.findByTestId('notepad-list')).toBeTruthy();
    expect((await stored(ports, note.id)).content).toBe('# 새 제목\n\n본문');
    expect(await screen.findByText('새 제목')).toBeTruthy();
  });

  it('flushes when the tab is switched', async () => {
    const { ports } = await openNotepad();
    const note = await openNote(ports, '회의');
    await type('탭 바꾸기 전에 쓴 글');
    await fireEvent.press(screen.getByTestId('notes-tab-storage'));
    await waitFor(async () => expect((await stored(ports, note.id)).content).toBe('탭 바꾸기 전에 쓴 글'));
  });

  it('flushes when the app goes to the background', async () => {
    let handler: ((s: string) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, h: (s: string) => void) => {
      handler = h;
      return { remove: jest.fn() };
    }) as never);
    const { ports } = await openNotepad();
    const note = await openNote(ports, '회의');
    await type('백그라운드로 가기 전 글');
    await act(async () => handler!('background'));
    await waitFor(async () => expect((await stored(ports, note.id)).content).toBe('백그라운드로 가기 전 글'));
  });

  it('never runs two saves of a note at once: an edit during a save is the follow-up', async () => {
    jest.useFakeTimers();
    let release!: () => void;
    let running = 0;
    let most = 0;
    const calls: string[] = [];
    const { ports } = await openNotepad((p) => {
      const real = p.notepad.update;
      p.notepad.update = async (id, content) => {
        running += 1;
        most = Math.max(most, running);
        calls.push(content);
        if (calls.length === 1) await new Promise<void>((r) => (release = r));
        const res = await real(id, content);
        running -= 1;
        return res;
      };
    });
    const note = await openNote(ports, '회의');
    await type('one');
    await wait(AUTOSAVE_MS);
    expect(calls).toEqual(['one']);
    await type('two');
    await wait(AUTOSAVE_MS);
    // the first is still out: the second waits for it
    expect(calls).toEqual(['one']);
    await act(async () => release());
    await wait(0);
    expect(calls).toEqual(['one', 'two']);
    expect(most).toBe(1);
    expect((await stored(ports, note.id)).content).toBe('two');
  });

  it('shows a failed save, keeps the text and retries on a tap', async () => {
    jest.useFakeTimers();
    let failNext = true;
    const { ports } = await openNotepad((p) => {
      const real = p.notepad.update;
      p.notepad.update = async (id, content) => (failNext ? { ok: false, error: 'offline' } : real(id, content));
    });
    const note = await openNote(ports, '회의');
    await type('못 보낸 글');
    await wait(AUTOSAVE_MS);
    const state = screen.getByTestId('notepad-save-state');
    expect(state.props.accessibilityRole).toBe('button');
    expect(screen.getByText('저장하지 못했어요')).toBeTruthy();

    failNext = false;
    await fireEvent.press(state);
    await wait(0);
    expect((await stored(ports, note.id)).content).toBe('못 보낸 글');
    expect(screen.getByTestId('notepad-save-state').props.children).toBe('저장됨');
  });

  it('shows the length message and does not drop the text when the note is too long', async () => {
    jest.useFakeTimers();
    const { ports } = await openNotepad();
    const note = await openNote(ports, '회의');
    await type('가'.repeat(200_001));
    await wait(AUTOSAVE_MS);
    expect(screen.getByText('메모가 너무 길어요. 조금 줄여 주세요')).toBeTruthy();
    expect((await stored(ports, note.id)).content).not.toHaveLength(200_001);
    // the back button keeps the user on the note (nothing was saved), not silently on the list
    await fireEvent.press(screen.getByTestId('notepad-back'));
    expect(screen.getByTestId('notepad-note')).toBeTruthy();
  });
});

describe('leaving and deleting', () => {
  it('a save that fails on the way out asks before the text is given up', async () => {
    jest.useFakeTimers();
    const { ports } = await openNotepad((p) => {
      p.notepad.update = async () => ({ ok: false, error: 'offline' });
    });
    const note = await openNote(ports, '회의');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await type('못 보낸 글');
    await fireEvent.press(screen.getByTestId('notepad-back'));
    await wait(0);
    expect(alert).toHaveBeenCalledWith('저장하지 못했어요', '지금 나가면 저장되지 않은 내용이 사라져요.', expect.any(Array));
    // still on the note until the user decides
    expect(screen.getByTestId('notepad-note')).toBeTruthy();
    const buttons = alert.mock.calls[0]![2] as { style?: string; onPress?: () => void }[];
    await act(async () => buttons.find((b) => b.style === 'destructive')!.onPress!());
    expect(await screen.findByTestId('notepad-list')).toBeTruthy();
    expect((await stored(ports, note.id)).content).not.toBe('못 보낸 글');
    alert.mockRestore();
  });

  it('leaving an empty note deletes it without asking', async () => {
    const { ports } = await openNotepad();
    const alert = jest.spyOn(Alert, 'alert');
    await fireEvent.press(screen.getByTestId('notepad-new'));
    await screen.findByTestId('notepad-note');
    await act(async () => webViewMock.post({ type: 'ready' }));
    expect(list(ports)).toHaveLength(4);
    await type('  \n ');
    await fireEvent.press(screen.getByTestId('notepad-back'));
    expect(await screen.findByTestId('notepad-list')).toBeTruthy();
    expect(list(ports)).toHaveLength(3);
    expect(alert).not.toHaveBeenCalled();
  });

  it('a note emptied by the user is deleted too, and leaving the tab does the same', async () => {
    const { ports } = await openNotepad();
    const note = await openNote(ports, '회의');
    await type('');
    await fireEvent.press(screen.getByTestId('notes-tab-storage'));
    await waitFor(() => expect(list(ports).some((n) => n.id === note.id)).toBe(false));
  });

  it('the trash button asks, then removes the note and shows the list', async () => {
    const { ports } = await openNotepad();
    const note = await openNote(ports, '제주');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await fireEvent.press(screen.getByTestId('notepad-delete'));
    expect(alert).toHaveBeenCalledWith('이 메모를 지울까요?', '지우면 되돌릴 수 없어요.', expect.any(Array));
    // cancelled: nothing happens
    expect(list(ports).some((n) => n.id === note.id)).toBe(true);
    const buttons = alert.mock.calls[0]![2] as { style?: string; onPress?: () => void }[];
    await act(async () => buttons.find((b) => b.style === 'destructive')!.onPress!());
    expect(await screen.findByTestId('notepad-list')).toBeTruthy();
    expect(list(ports).some((n) => n.id === note.id)).toBe(false);
  });
});

describe('other devices', () => {
  it('a note deleted elsewhere closes the editor and says so', async () => {
    const { ports } = await openNotepad();
    const note = await openNote(ports, '회의');
    await act(async () => void (await ports.notepad.remove(note.id)));
    expect(await screen.findByTestId('notepad-list')).toBeTruthy();
    expect(await screen.findByText('다른 기기에서 지운 메모예요')).toBeTruthy();
  });

  it('saving a note deleted elsewhere does the same', async () => {
    jest.useFakeTimers();
    // the list has not heard of it yet: only the failed save tells
    const { ports } = await openNotepad((p) => {
      p.notepad.update = async () => ({ ok: false, error: 'gone', reason: 'gone' });
    });
    const note = await openNote(ports, '회의');
    await type('삭제된 메모에 쓴 글');
    await wait(AUTOSAVE_MS);
    expect(screen.getByTestId('notepad-list')).toBeTruthy();
    expect(screen.getByText('다른 기기에서 지운 메모예요')).toBeTruthy();
    expect(list(ports).some((n) => n.id === note.id)).toBe(true);
  });

  it('changed text from another device is sent to the page when nothing is unsaved here', async () => {
    const { ports } = await openNotepad();
    const note = await openNote(ports, '회의');
    await act(async () => void (await ports.notepad.update(note.id, '# 다른 기기에서 고친 글')));
    await waitFor(() => expect(sentOf('set')).toEqual([{ type: 'set', content: '# 다른 기기에서 고친 글' }]));
  });

  it('does not touch the text when there are unsaved edits here', async () => {
    jest.useFakeTimers();
    const { ports } = await openNotepad();
    const note = await openNote(ports, '회의');
    await type('여기서 쓰는 중');
    await act(async () => void (await ports.notepad.update(note.id, '다른 기기의 글')));
    await wait(100);
    expect(sentOf('set')).toEqual([]);
    // and our save then wins (last write wins)
    await wait(AUTOSAVE_MS);
    expect((await stored(ports, note.id)).content).toBe('여기서 쓰는 중');
  });

  it('does not echo our own save back into the page', async () => {
    jest.useFakeTimers();
    const { ports } = await openNotepad();
    await openNote(ports, '회의');
    await type('내가 쓴 글');
    await wait(AUTOSAVE_MS);
    await wait(50);
    expect(sentOf('set')).toEqual([]);
  });
});

describe('pictures and export', () => {
  it('answers every picture request from the page, even when the picture is unavailable', async () => {
    const { ports } = await openNotepad();
    await openNote(ports, '회의');
    await act(async () => webViewMock.post({ type: 'image', src: 'tarry-file:99999999-9999-4999-8999-999999999999' }));
    await waitFor(() => expect(sentOf('image')).toEqual([{ type: 'image', src: 'tarry-file:99999999-9999-4999-8999-999999999999', url: null }]));
  });

  it('exports the current text, unsaved edits included, to the share sheet', async () => {
    const { ports } = await openNotepad();
    await openNote(ports, '회의');
    await type('# 새 제목\n\n내용');
    await fireEvent.press(screen.getByTestId('notepad-export'));
    await fireEvent.press(await screen.findByTestId('note-export-md'));
    await waitFor(() => expect(shareTextFile).toHaveBeenCalledWith('새 제목.md', '# 새 제목\n\n내용'));
  });

  it('exports a PDF of the page the editor makes, in the light colours', async () => {
    const { ports } = await openNotepad();
    await openNote(ports, '회의');
    await type('# 새 제목\n\n내용');
    await fireEvent.press(screen.getByTestId('notepad-export'));
    await fireEvent.press(await screen.findByTestId('note-export-pdf'));
    await waitFor(() => expect(sentOf('print')).toHaveLength(1));
    const asked = sentOf('print')[0] as unknown as { id: string };
    expect(asked).toMatchObject({ content: '# 새 제목\n\n내용', title: '새 제목', zoom: 0.9375, theme: { text: '#2A2622' } });
    await act(async () => webViewMock.post({ type: 'printed', id: asked.id, html: '<p>내용</p>' }));
    await waitFor(() => expect(sharePdf).toHaveBeenCalledWith('새 제목.pdf', '<p>내용</p>'));
  });

  it('shows the page cuts of the PDF on request and hides them again', async () => {
    const { ports } = await openNotepad();
    await openNote(ports, '회의');
    const last = () => (sentOf('pages') as unknown as { guides: unknown }[]).at(-1)?.guides;
    expect(last()).toBeUndefined();
    await fireEvent.press(screen.getByTestId('notepad-pages'));
    await waitFor(() => expect(last()).toMatchObject({ zoom: 0.9375, theme: { text: '#2A2622', fontSize: 15 }, labels: { page: '{n}쪽', total: '모두 {n}쪽' } }));
    await fireEvent.press(screen.getByTestId('notepad-pages'));
    await waitFor(() => expect(last()).toBeNull());
  });

  it('says so when the page cannot be made', async () => {
    const { ports } = await openNotepad();
    await openNote(ports, '회의');
    await fireEvent.press(screen.getByTestId('notepad-export'));
    await fireEvent.press(await screen.findByTestId('note-export-pdf'));
    await waitFor(() => expect(sentOf('print')).toHaveLength(1));
    const { id } = sentOf('print')[0] as unknown as { id: string };
    await act(async () => webViewMock.post({ type: 'printed', id, html: null }));
    expect(await screen.findByText('파일로 내보내지 못했어요')).toBeTruthy();
  });

  it('does nothing for an empty note', async () => {
    const { ports } = await openNotepad();
    await openNote(ports, '회의');
    await type('');
    (shareTextFile as jest.Mock).mockClear();
    await fireEvent.press(screen.getByTestId('notepad-export'));
    expect(screen.queryByTestId('note-export-md')).toBeNull();
    expect(shareTextFile).not.toHaveBeenCalled();
  });

  it('says so when the export fails', async () => {
    const { ports } = await openNotepad();
    await openNote(ports, '회의');
    (shareTextFile as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await fireEvent.press(screen.getByTestId('notepad-export'));
    await fireEvent.press(await screen.findByTestId('note-export-md'));
    expect(await screen.findByText('파일로 내보내지 못했어요')).toBeTruthy();
  });
});

describe('swiping right in 메모장', () => {
  /** A finished sideways drag on the chat screen, the way the gesture handler reports it. */
  const swipeRight = () =>
    act(async () => {
      fireGestureHandler(getByGestureTestId('chat-swipe'), [
        { translationX: 0, velocityX: 0 },
        { translationX: 60, velocityX: 300 },
        { translationX: 140, velocityX: 900 },
      ]);
      await new Promise((r) => setTimeout(r, 300));
    });

  it('goes back to the latest chat from the list of notes, like in 저장소', async () => {
    const { ports } = await openNotepad();
    const notesId = notesIdOf(ports);
    expect(getByGestureTestId('chat-swipe').config.enabled).not.toBe(false);
    await swipeRight();
    await waitFor(() => expect(appStateStore.getSnapshot().activeConversationId).not.toBe(notesId));
  });

  it('is off while a note is open in the editor, and on again after leaving it', async () => {
    const { ports } = await openNotepad();
    await openNote(ports, '장보기');
    await waitFor(() => expect(getByGestureTestId('chat-swipe').config.enabled).toBe(false));
    await fireEvent.press(screen.getByTestId('notepad-back'));
    await screen.findByTestId('notepad-view');
    await waitFor(() => expect(getByGestureTestId('chat-swipe').config.enabled).not.toBe(false));
  });
});

describe('the chat tab in the tab bar', () => {
  // the mocked Tabs.Screen draws nothing; this one keeps each tab's listeners so a test can press the tab
  const { Tabs } = jest.requireMock('expo-router') as { Tabs: { Screen: unknown } };
  const realScreen = Tabs.Screen;
  let listeners: Record<string, { tabPress?: () => void } | undefined> = {};
  beforeEach(() => {
    listeners = {};
    Tabs.Screen = (p: { name: string; listeners?: { tabPress?: () => void } }) => {
      listeners[p.name] = p.listeners;
      return null;
    };
  });
  afterEach(() => {
    Tabs.Screen = realScreen;
  });
  const pressChatTab = () => act(async () => listeners.index?.tabPress?.());

  const openWithTabs = async () => {
    const view = await renderScreen(
      <>
        <TabsLayout />
        <ChatTab />
      </>,
    );
    await act(async () => setActiveConversation(notesIdOf(view.ports)));
    await screen.findByTestId('notepad-view');
    return view;
  };

  it('brings back the latest chat even while a note is open, and saves the note first', async () => {
    const { ports } = await openWithTabs();
    const notesId = notesIdOf(ports);
    const note = await openNote(ports, '장보기');
    await type('장보기\n\n우유');
    await pressChatTab();
    await waitFor(() => expect(appStateStore.getSnapshot().activeConversationId).not.toBe(notesId));
    expect(ports.chat.conversations.getSnapshot().find((c) => c.id === appStateStore.getSnapshot().activeConversationId)?.kind).not.toBe('notes');
    await waitFor(async () => {
      const saved = await ports.notepad.get(note.id);
      expect(saved.ok && saved.value?.content).toBe('장보기\n\n우유');
    });
  });

  it('leaves a chat that is already open alone', async () => {
    const { ports } = await renderScreen(
      <>
        <TabsLayout />
        <ChatTab />
      </>,
    );
    const chat = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    await act(async () => setActiveConversation(chat.id));
    await pressChatTab();
    expect(appStateStore.getSnapshot().activeConversationId).toBe(chat.id);
  });
});

describe('the toolbar of an open note', () => {
  it('shows only with a note open and passes the tool on to the page', async () => {
    const { ports } = await openNotepad();
    expect(screen.queryByTestId('note-toolbar')).toBeNull();
    await openNote(ports, '제주');
    expect(screen.getByTestId('note-toolbar')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('note-tool-toggle'));
    expect(sentOf('command')).toEqual([{ type: 'command', name: 'toggle' }]);
  });

  it('marks the tools that are on at the caret', async () => {
    const { ports } = await openNotepad();
    await openNote(ports, '제주');
    await act(async () => webViewMock.post({ type: 'state', active: ['bold'] }));
    expect(screen.getByTestId('note-tool-bold').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId('note-tool-quote').props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.getByTestId('note-tool-indent').props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => webViewMock.post({ type: 'state', active: ['bulletList'], canIndent: true }));
    expect(screen.getByTestId('note-tool-indent').props.accessibilityState).not.toMatchObject({ disabled: true });
    expect(screen.getByTestId('note-tool-outdent').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('the highlighter opens its colours; picking one, or none, goes to the page', async () => {
    const { ports } = await openNotepad();
    await openNote(ports, '제주');
    await fireEvent.press(screen.getByTestId('note-tool-highlight'));
    expect(sentOf('command')).toEqual([]);
    await fireEvent.press(screen.getByTestId('note-color-green'));
    expect(sentOf('command')).toEqual([{ type: 'command', name: 'highlight', color: 'green' }]);
    expect(screen.queryByTestId('note-palette')).toBeNull();
    await act(async () => webViewMock.post({ type: 'state', active: ['highlight'], highlight: 'green' }));
    await fireEvent.press(screen.getByTestId('note-tool-highlight'));
    expect(screen.getByTestId('note-color-green').props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(screen.getByTestId('note-color-none'));
    expect(sentOf('command')[1]).toEqual({ type: 'command', name: 'highlight', color: null });
  });

  const pickPicture = async (ports: TarryPorts) => {
    jest.spyOn(ImagePicker, 'requestMediaLibraryPermissionsAsync').mockResolvedValue({ granted: true } as never);
    jest.spyOn(ImagePicker, 'launchImageLibraryAsync').mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///p.jpg', fileName: 'p.jpg', mimeType: 'image/jpeg', fileSize: 10 }] } as never);
    await openNote(ports, '제주');
    await fireEvent.press(screen.getByTestId('note-tool-picture'));
    await fireEvent.press(await screen.findByTestId('note-picture-library'));
  };

  it('a picked picture shows at once, is filed in the note picture folder and then written into the note', async () => {
    const { ports } = await openNotepad();
    await pickPicture(ports);
    await waitFor(() => expect(sentOf('imageEnd')).toHaveLength(1), { timeout: 3000 });
    const { files, folders } = ports.storage.state.getSnapshot();
    const folder = folders.find((f) => f.name === '메모장 사진' && f.parent_id === null)!;
    const file = files.find((f) => f.file_name === 'p.jpg')!;
    expect(file.folder_id).toBe(folder.id);
    const start = sentOf('imageStart')[0]!;
    expect(start.preview).toBe('data:image/png;base64,AA');
    expect(sentOf('imageEnd')[0]).toEqual({ type: 'imageEnd', id: start.id, image: { src: `tarry-file:${file.id}`, alt: 'p.jpg' } });
    // the page gets the bytes before the reference, so it never asks for them
    const kinds = webViewMock.sent.map((m) => m.type);
    expect(kinds.lastIndexOf('image')).toBeLessThan(kinds.indexOf('imageEnd'));
  });

  it('takes the spinner away and says why when the picture could not be stored', async () => {
    const { ports } = await openNotepad((p) => {
      p.storage.upload = async () => ({ ok: false, error: '연결이 끊겼어요' });
    });
    await pickPicture(ports);
    await waitFor(() => expect(sentOf('imageEnd')).toEqual([expect.objectContaining({ image: null })]), { timeout: 3000 });
    expect(await screen.findByText(/연결이 끊겼어요/)).toBeTruthy();
  });
});

describe('the small chat next to a note', () => {
  it('opens over the note, sends with the open note to the latest chat, and closes', async () => {
    const sent: unknown[] = [];
    const { ports } = await openNotepad((p) => {
      const send = p.chat.send;
      p.chat.send = (input) => (sent.push(input), send(input));
    });
    const note = await openNote(ports, '제주');
    await fireEvent.press(screen.getByTestId('note-chat-open'));
    expect(await screen.findByTestId('note-chat-messages')).toBeTruthy();
    expect(screen.getByTestId('notepad-webview')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('composer-input'), '이 메모 요약해줘');
    await fireEvent.press(screen.getByTestId('send-button'));
    const latest = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    expect(sent).toEqual([expect.objectContaining({ conversationId: latest.id, text: '이 메모 요약해줘', openNoteId: note.id })]);
    await fireEvent.press(screen.getByTestId('note-chat-close'));
    expect(screen.queryByTestId('note-chat')).toBeNull();
    expect(screen.getByTestId('notepad-note')).toBeTruthy();
  });

  it('is there on the list too (with no note named), and the big chat is one tap away', async () => {
    const sent: { openNoteId?: string }[] = [];
    const { ports } = await openNotepad((p) => {
      const send = p.chat.send;
      p.chat.send = (input) => (sent.push(input), send(input));
    });
    await fireEvent.press(screen.getByTestId('note-chat-open'));
    await fireEvent.changeText(await screen.findByTestId('composer-input'), '안녕');
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(sent[0]!.openNoteId).toBeUndefined();
    await fireEvent.press(screen.getByTestId('note-chat-expand'));
    const latest = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    expect(appStateStore.getSnapshot().activeConversationId).toBe(latest.id);
  });

  it('새 대화 goes on in a chat of its own', async () => {
    const { ports } = await openNotepad();
    const before = ports.chat.conversations.getSnapshot().length;
    await fireEvent.press(screen.getByTestId('note-chat-open'));
    await fireEvent.press(await screen.findByTestId('note-chat-new'));
    await waitFor(() => expect(ports.chat.conversations.getSnapshot()).toHaveLength(before + 1));
    expect(await screen.findByText(/고쳐 달라고 해 보세요/)).toBeTruthy();
  });
});

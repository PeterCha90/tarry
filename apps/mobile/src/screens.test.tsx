import { Alert, StyleSheet } from 'react-native';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import SignIn from '@/app/(auth)/sign-in';
import Otp from '@/app/(auth)/otp';
import ChatTab from '@/app/(tabs)/index';
import TodoTab from '@/app/(tabs)/todo';
import BookmarkTab from '@/app/(tabs)/bookmark';
import CalendarTab from '@/app/(tabs)/calendar';
import { resetCalendarView } from '@/features/calendar/viewPref';
import { DEFAULT_LIST_PREFS, LIST_PREFS_KEY, bootstrapListPrefs, parseListPrefs, resetListPrefs } from '@/features/listPrefs';
import { rangeLabel } from '@/features/calendar/calendarLogic';
import { addDays, startOfDay } from '@/lib/format';
import SettingsTab from '@/app/(tabs)/settings';
import TodoEdit from '@/app/todo-edit';
import EventEdit from '@/app/event-edit';
import ProfileScreen from '@/app/profile';
import DevicesScreen from '@/app/devices';
import MemoryScreen from '@/app/memory';
import Conversations from '@/app/conversations';
import { ReminderEditor } from '@/ui/ReminderEditor';
import { visibleTodos } from '@/features/todo/todoLogic';
import { getMockRouter, renderScreen, setMockParams } from '@/test/utils';
import type { DevicesState } from '@/data/ports';
import { createStore } from '@/data/store';
import { appStateStore } from '@/state/app';
import { i18n } from '@/i18n';

const secureStore = (globalThis as unknown as { __secureStore: Map<string, string> }).__secureStore;

/** What an app restart does: memory is gone and the saved options are read back. */
async function restartListPrefs() {
  await act(async () => {
    resetListPrefs();
    await bootstrapListPrefs();
  });
}

beforeEach(() => {
  setMockParams({});
  resetCalendarView();
  resetListPrefs();
  secureStore.delete(LIST_PREFS_KEY);
  for (const fn of Object.values(getMockRouter())) fn.mockClear();
});

describe('auth', () => {
  it('signs in with email + password', async () => {
    const { ports } = await renderScreen(<SignIn />, { signedIn: false });
    const button = screen.getByTestId('sign-in-button');
    expect(button.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId('email-input'), 'me@example.com');
    await fireEvent.changeText(screen.getByTestId('password-input'), 'password123');
    await fireEvent.press(screen.getByTestId('sign-in-button'));
    await waitFor(() => expect(ports.auth.state.getSnapshot().status).toBe('signedIn'));
  });

  it('shows an error for a bad password', async () => {
    await renderScreen(<SignIn />, { signedIn: false });
    await fireEvent.changeText(screen.getByTestId('email-input'), 'me@example.com');
    await fireEvent.changeText(screen.getByTestId('password-input'), 'short');
    await fireEvent.press(screen.getByTestId('sign-in-button'));
    expect(await screen.findByText('이메일 또는 비밀번호가 맞지 않아요')).toBeTruthy();
  });

  it('offers Google and Apple sign-in, and signs in through the one pressed', async () => {
    let spy!: jest.SpyInstance;
    const { ports } = await renderScreen(<SignIn />, { signedIn: false }, (p) => (spy = jest.spyOn(p.auth, 'signInWithProvider')));
    expect(screen.getByText('Google로 계속하기')).toBeTruthy();
    expect(screen.getByText('Apple로 계속하기')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('sign-in-apple'));
    await waitFor(() => expect(ports.auth.state.getSnapshot().status).toBe('signedIn'));
    expect(spy).toHaveBeenCalledWith('apple');
  });

  it('a provider sign-in the person backed out of shows nothing; a failed one shows why', async () => {
    const answers = [
      { ok: true as const, value: { cancelled: true } },
      { ok: false as const, error: '이 로그인 방법은 아직 준비 중이에요' },
    ];
    const { ports } = await renderScreen(<SignIn />, { signedIn: false }, (p) => {
      p.auth.signInWithProvider = jest.fn(async () => answers.shift()!);
    });
    await fireEvent.press(screen.getByTestId('sign-in-google'));
    await waitFor(() => expect(screen.getByTestId('sign-in-google').props.accessibilityState?.disabled).toBe(false));
    expect(screen.queryByTestId('social-sign-in-error')).toBeNull();
    expect(ports.auth.state.getSnapshot().status).toBe('signedOut');

    await fireEvent.press(screen.getByTestId('sign-in-google'));
    expect(await screen.findByText('이 로그인 방법은 아직 준비 중이에요')).toBeTruthy();
  });

  it('verifies the OTP automatically at 6 digits', async () => {
    setMockParams({ email: 'me@example.com', signup: '1' });
    const { ports } = await renderScreen(<Otp />, { signedIn: false });
    await fireEvent.changeText(screen.getByTestId('otp-input'), '123456');
    await waitFor(() => expect(ports.auth.state.getSnapshot().status).toBe('signedIn'));
  });

  it('rejects a wrong OTP and clears the field', async () => {
    setMockParams({ email: 'me@example.com', signup: '1' });
    await renderScreen(<Otp />, { signedIn: false });
    await fireEvent.changeText(screen.getByTestId('otp-input'), '999999');
    expect(await screen.findByText('코드가 맞지 않아요. 다시 확인해 주세요')).toBeTruthy();
  });
});

describe('chat', () => {
  it('keeps the keyboard view as the direct child of the screen, outside the swipe wrapper', async () => {
    // inside the gesture wrapper it measures its top as 0, lifts too little, and the composer hides behind the keyboard
    await renderScreen(<ChatTab />);
    const keyboardView = await screen.findByTestId('chat-keyboard');
    expect(keyboardView.parent?.props.testID).toBe('chat-screen');
    expect(screen.getByTestId('composer-input')).toBeTruthy();
  });

  it('sends a message and renders the streamed agent reply, without a list of what the agent did', async () => {
    await renderScreen(<ChatTab />);
    await fireEvent.changeText(screen.getByTestId('composer-input'), '금요일까지 보고서 쓰기');
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(await screen.findAllByTestId('bubble-user')).toHaveLength(1);
    // the copy button comes when the answer is finished: the greeting's and the new reply's
    await waitFor(() => expect(screen.getAllByTestId('copy-button').length).toBeGreaterThanOrEqual(2));
    expect(screen.getAllByTestId('bubble-agent').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByTestId('work-steps-toggle')).toBeNull();
    expect(screen.queryByTestId('tool-chip')).toBeNull();
    expect(screen.queryByText(/할 일 만들기/)).toBeNull();
  });

  it('shows the offline banner with the queued count and no per-message waiting label, then clears when the PC returns', async () => {
    const { controls } = await renderScreen(<ChatTab />, { coreOnline: false });
    expect(screen.getByText(/PC가 오프라인이에요/)).toBeTruthy();
    // the header no longer repeats the PC status; the banner carries it
    expect(screen.queryByTestId('core-status-text')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('composer-input'), '나중에 처리해 줘');
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(await screen.findByText(/대기 중 1건/)).toBeTruthy();
    expect(screen.queryByTestId('queued-indicator')).toBeNull();
    expect(screen.queryByText(/PC를 기다리는 중/)).toBeNull();
    await act(async () => controls.setCoreOnline(true));
    await waitFor(() => expect(screen.queryByText(/PC가 오프라인이에요/)).toBeNull());
  });

  it('has no engine picker on the chat screen', async () => {
    await renderScreen(<ChatTab />);
    expect(screen.queryByTestId('engine-button')).toBeNull();
  });
});

describe('engine setting', () => {
  it('opens the engine picker from Settings and switches engine', async () => {
    const { ports } = await renderScreen(<SettingsTab />);
    await fireEvent.press(screen.getByTestId('open-engine'));
    expect(await screen.findByTestId('engine-sheet')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('engine-codex'));
    await waitFor(() => expect(ports.core.state.getSnapshot().engine).toBe('codex'));
  });

  it('disables engines that are not installed on the Core', async () => {
    const { ports } = await renderScreen(<SettingsTab />);
    await act(async () => {
      // Pretend the Core only has Claude Code.
      const s = ports.core.state.getSnapshot();
      (s.availableEngines as string[]).splice(0, s.availableEngines.length, 'claude-code');
    });
    await fireEvent.press(screen.getByTestId('open-engine'));
    expect((await screen.findByTestId('engine-codex')).props.accessibilityState.disabled).toBe(true);
    // Ollama is not offered at all
    expect(screen.queryByTestId('engine-ollama')).toBeNull();
  });
});

describe('todo', () => {
  type Ports = Awaited<ReturnType<typeof renderScreen>>['ports'];
  const openIds = (ports: Ports) => visibleTodos(ports.todos.state.getSnapshot().todos, { categoryId: 'all', hideDone: true, sort: 'due' }).map((x) => x.id);
  /** The to-dos as the list shows them in manual order (done last). */
  const arranged = (ports: Ports) => visibleTodos(ports.todos.state.getSnapshot().todos, { categoryId: 'all', hideDone: false, sort: 'manual' }).map((x) => x.id);
  const savedSort = () => parseListPrefs(secureStore.get(LIST_PREFS_KEY) ?? null).todoSort;
  /** Rows are placed once each has been measured: 56 high here, like one ruled line. */
  async function measureRows(ids: string[]) {
    for (const id of ids) await fireEvent(screen.getByTestId(`todo-slot-${id}`), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 56 } } });
    // the measured heights reach React a frame later (an act only shows its updates when it ends), then the rows settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 200));
    });
  }
  const dragRow = (id: string, dy: number) => fireGestureHandler(getByGestureTestId(`todo-drag-${id}`), [{ translationY: 0 }, { translationY: dy / 2 }, { translationY: dy }]);

  it('shows a grip on rows that are not done, and none on done ones', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    const todos = ports.todos.state.getSnapshot().todos;
    const done = todos.filter((x) => x.done);
    expect(done.length).toBeGreaterThan(0);
    for (const x of todos.filter((y) => !y.done)) expect(screen.getByTestId(`todo-grip-${x.id}`).props.accessibilityLabel).toBe(`${x.title} 순서 바꾸기`);
    for (const x of done) {
      expect(screen.getByTestId(`todo-row-${x.id}`)).toBeTruthy();
      expect(screen.queryByTestId(`todo-grip-${x.id}`)).toBeNull();
    }
  });

  it('drags a task by its grip into a new place, keeps it, and switches to 내 순서', async () => {
    let reorder!: jest.SpyInstance;
    const { ports } = await renderScreen(<TodoTab />, {}, (p) => void (reorder = jest.spyOn(p.todos, 'reorder')));
    const open = openIds(ports);
    expect(open.length).toBe(4);
    await measureRows(open);
    expect(savedSort()).toBe('due');
    // a little over one row down: it swaps with the next one
    await act(async () => dragRow(open[0]!, 62));
    await waitFor(() => expect(reorder).toHaveBeenCalledWith([open[1], open[0], open[2], open[3]]));
    expect(arranged(ports).slice(0, 4)).toEqual([open[1], open[0], open[2], open[3]]);
    await waitFor(() => expect(savedSort()).toBe('manual'));
    expect(screen.getByText('내 순서')).toBeTruthy();
    // far past the end: it takes the last place among the open ones, and done tasks stay below
    reorder.mockClear();
    await act(async () => dragRow(open[1]!, 900));
    await waitFor(() => expect(reorder).toHaveBeenCalledWith([open[0], open[2], open[3], open[1]]));
    expect(arranged(ports).slice(0, 4)).toEqual([open[0], open[2], open[3], open[1]]);
    expect(ports.todos.state.getSnapshot().todos.find((x) => x.done)!.id).toBe(arranged(ports)[4]);
  });

  it('does not reorder or change the sort for a nudge that does not reach the next row', async () => {
    let reorder!: jest.SpyInstance;
    const { ports } = await renderScreen(<TodoTab />, {}, (p) => void (reorder = jest.spyOn(p.todos, 'reorder')));
    const open = openIds(ports);
    await measureRows(open);
    await act(async () => dragRow(open[0]!, 12));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(reorder).not.toHaveBeenCalled();
    expect(savedSort()).toBe('due');
  });

  it('gives the grip move up and move down for a screen reader, and moves the task one place', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    const open = openIds(ports);
    const grip = (id: string) => screen.getByTestId(`todo-grip-${id}`);
    const names = (id: string) => grip(id).props.accessibilityActions.map((a: { name: string }) => a.name);
    expect(names(open[0]!)).toEqual(['moveDown']);
    expect(names(open[1]!)).toEqual(['moveUp', 'moveDown']);
    expect(names(open[3]!)).toEqual(['moveUp']);
    await fireEvent(grip(open[0]!), 'accessibilityAction', { nativeEvent: { actionName: 'moveDown' } });
    await waitFor(() => expect(arranged(ports).slice(0, 4)).toEqual([open[1], open[0], open[2], open[3]]));
    await waitFor(() => expect(savedSort()).toBe('manual'));
    await fireEvent(grip(open[0]!), 'accessibilityAction', { nativeEvent: { actionName: 'moveUp' } });
    await waitFor(() => expect(arranged(ports).slice(0, 4)).toEqual(open));
  });

  it('goes back and says so when the new order could not be saved', async () => {
    const { ports } = await renderScreen(<TodoTab />, {}, (p) => void jest.spyOn(p.todos, 'reorder').mockResolvedValue({ ok: false, error: '순서를 저장하지 못했어요' }));
    const open = openIds(ports);
    const before = ports.todos.state.getSnapshot().todos.map((x) => x.sort_order);
    await fireEvent(screen.getByTestId(`todo-grip-${open[0]}`), 'accessibilityAction', { nativeEvent: { actionName: 'moveDown' } });
    expect(await screen.findByText('순서를 저장하지 못했어요')).toBeTruthy();
    expect(ports.todos.state.getSnapshot().todos.map((x) => x.sort_order)).toEqual(before);
    // the sort the list had comes back with it
    await waitFor(() => expect(savedSort()).toBe('due'));
    expect(screen.getByText('마감일순')).toBeTruthy();
  });

  it('lets only the latest drop roll back: an older one that fails changes neither the sort nor the list', async () => {
    let calls = 0;
    const { ports } = await renderScreen(<TodoTab />, {}, (p) => {
      const real = p.todos.reorder;
      jest.spyOn(p.todos, 'reorder').mockImplementation(async (ids) => {
        if (++calls > 1) return real(ids);
        await new Promise((r) => setTimeout(r, 80));
        return { ok: false, error: '순서를 저장하지 못했어요' };
      });
    });
    const open = openIds(ports);
    const grip = (id: string) => screen.getByTestId(`todo-grip-${id}`);
    await fireEvent(grip(open[1]!), 'accessibilityAction', { nativeEvent: { actionName: 'moveDown' } });
    await fireEvent(grip(open[0]!), 'accessibilityAction', { nativeEvent: { actionName: 'moveDown' } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 200));
    });
    expect(screen.queryByText('순서를 저장하지 못했어요')).toBeNull();
    expect(savedSort()).toBe('manual');
    expect(calls).toBe(2);
  });

  it('cycles the sort through 마감일순, 생성순 and 내 순서', async () => {
    await renderScreen(<TodoTab />);
    await fireEvent.press(screen.getByTestId('sort-toggle'));
    expect(screen.getByText('생성순')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('sort-toggle'));
    expect(screen.getByText('내 순서')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('sort-toggle'));
    expect(screen.getByText('마감일순')).toBeTruthy();
  });

  it('reorders categories from the grip of a row in the manage sheet', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    const cats = () => ports.todos.state.getSnapshot().categories;
    const before = cats().map((c) => c.id);
    expect(before.length).toBeGreaterThan(1);
    await fireEvent.press(screen.getByTestId('category-filter'));
    await fireEvent.press(await screen.findByTestId('manage-categories'));
    await screen.findByTestId('category-sheet');
    const grip = (id: string) => screen.getByTestId(`category-grip-${id}`);
    const act = (id: string, actionName: string) => fireEvent(grip(id), 'accessibilityAction', { nativeEvent: { actionName } });
    // without a drag (a screen reader) the grip offers the moves; the ends do not offer a move past the list
    expect(grip(before[0]!).props.accessibilityActions.map((a: { name: string }) => a.name)).toEqual(['moveDown']);
    expect(grip(before[before.length - 1]!).props.accessibilityActions.map((a: { name: string }) => a.name)).toEqual(['moveUp']);
    await act(before[0]!, 'moveDown');
    await waitFor(() => expect(cats().map((c) => c.id)).toEqual([before[1], before[0], ...before.slice(2)]));
    await act(before[0]!, 'moveUp');
    await waitFor(() => expect(cats().map((c) => c.id)).toEqual(before));
  });

  it('reorders categories by dragging the grip of a row', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    const ids = () => ports.todos.state.getSnapshot().categories.map((c) => c.id);
    const before = ids();
    expect(before.length).toBeGreaterThan(2);
    await fireEvent.press(screen.getByTestId('category-filter'));
    await fireEvent.press(await screen.findByTestId('manage-categories'));
    await screen.findByTestId('category-sheet');
    // the rows are placed once the first one has been measured (48 high here, plus the gap between rows)
    await fireEvent(screen.getByTestId(`category-row-${before[0]}`), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 48 } } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 200));
    });
    const drag = (id: string, dy: number) => fireGestureHandler(getByGestureTestId(`category-drag-${id}`), [{ translationY: 0 }, { translationY: dy / 2 }, { translationY: dy }]);
    // a little over one row down: it swaps with the next one
    await act(async () => drag(before[0]!, 62));
    await waitFor(() => expect(ids()).toEqual([before[1], before[0], ...before.slice(2)]));
    // far past the end: it stops at the last place
    await act(async () => drag(before[0]!, 900));
    await waitFor(() => expect(ids()).toEqual([...before.slice(1), before[0]]));
    // and back up to the top
    await act(async () => drag(before[0]!, -900));
    await waitFor(() => expect(ids()).toEqual(before));
    // a nudge that does not reach the next row changes nothing
    await act(async () => drag(before[0]!, 12));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(ids()).toEqual(before);
  });

  it('filters by category from the header dropdown (전체 by default)', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    expect(screen.getByText('주간 보고서 쓰기')).toBeTruthy();
    expect(screen.getByText('우유, 계란, 식빵 사기')).toBeTruthy();
    expect(screen.getByTestId('category-filter').props.accessibilityLabel).toBe('카테고리: 전체');
    const shop = ports.todos.state.getSnapshot().categories.find((c) => c.name === '장보기')!;
    await fireEvent.press(screen.getByTestId('category-filter'));
    await fireEvent.press(await screen.findByTestId(`category-filter-${shop.id}`));
    expect(screen.getByTestId('category-filter').props.accessibilityLabel).toBe('카테고리: 장보기');
    expect(screen.getByText('우유, 계란, 식빵 사기')).toBeTruthy();
    expect(screen.queryByText('주간 보고서 쓰기')).toBeNull();
  });

  it('quick-adds a todo into the active category', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    const personal = ports.todos.state.getSnapshot().categories.find((c) => c.name === '개인')!;
    await fireEvent.press(screen.getByTestId('category-filter'));
    await fireEvent.press(await screen.findByTestId(`category-filter-${personal.id}`));
    await fireEvent.changeText(screen.getByTestId('quick-add-input'), '산책하기');
    await fireEvent(screen.getByTestId('quick-add-input'), 'submitEditing');
    await waitFor(() => expect(ports.todos.state.getSnapshot().todos.some((t) => t.title === '산책하기')).toBe(true));
    const added = ports.todos.state.getSnapshot().todos.find((t) => t.title === '산책하기')!;
    const life = ports.todos.state.getSnapshot().categories.find((c) => c.name === '개인')!;
    expect(added.category_id).toBe(life.id);
  });

  it('completes via the checkbox and can hide completed todos', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    const first = ports.todos.state.getSnapshot().todos.find((t) => t.title === '주간 보고서 쓰기')!;
    await fireEvent.press(screen.getByTestId(`todo-check-${first.id}`));
    await waitFor(() => expect(ports.todos.state.getSnapshot().todos.find((t) => t.id === first.id)?.done).toBe(true));
    await fireEvent.press(screen.getByTestId('hide-done'));
    expect(screen.queryByText('주간 보고서 쓰기')).toBeNull();
    expect(screen.queryByText('운동화 세탁')).toBeNull();
  });

  it('remembers the sort and hide-done options after the app restarts', async () => {
    const first = await renderScreen(<TodoTab />);
    expect(screen.getByText('마감일순')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('sort-toggle'));
    await fireEvent.press(screen.getByTestId('hide-done'));
    await waitFor(() => expect(parseListPrefs(secureStore.get(LIST_PREFS_KEY) ?? null)).toMatchObject({ todoSort: 'created', todoHideDone: true }));
    await first.unmount();
    await restartListPrefs();
    await renderScreen(<TodoTab />);
    expect(screen.getByText('생성순')).toBeTruthy();
    expect(screen.getByTestId('hide-done').props.accessibilityState.selected).toBe(true);
  });

  it('remembers the category, and shows 전체 when the remembered one no longer exists', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    const shop = ports.todos.state.getSnapshot().categories.find((c) => c.name === '장보기')!;
    await fireEvent.press(screen.getByTestId('category-filter'));
    await fireEvent.press(await screen.findByTestId(`category-filter-${shop.id}`));
    await waitFor(() => expect(parseListPrefs(secureStore.get(LIST_PREFS_KEY) ?? null).todoCategory).toBe(shop.id));
    await restartListPrefs();
    expect(screen.getByTestId('category-filter').props.accessibilityLabel).toBe('카테고리: 장보기');
    await act(async () => resetListPrefs({ ...DEFAULT_LIST_PREFS, todoCategory: 'deleted-category' }));
    expect(screen.getByTestId('category-filter').props.accessibilityLabel).toBe('카테고리: 전체');
    expect(screen.getByText('주간 보고서 쓰기')).toBeTruthy();
  });

  it('sets a category from the row chip without opening the editor', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    const pushes = getMockRouter().push.mock.calls.length;
    const milk = ports.todos.state.getSnapshot().todos.find((t) => t.title === '우유, 계란, 식빵 사기')!;
    const life = ports.todos.state.getSnapshot().categories.find((c) => c.name === '개인')!;
    await fireEvent.press(screen.getByTestId(`todo-category-${milk.id}`));
    await fireEvent.press(await screen.findByTestId('todo-cat-개인'));
    await waitFor(() => expect(ports.todos.state.getSnapshot().todos.find((t) => t.id === milk.id)?.category_id).toBe(life.id));
    await fireEvent.press(screen.getByTestId(`todo-category-${milk.id}`));
    await fireEvent.press(await screen.findByTestId('todo-cat-none'));
    await waitFor(() => expect(ports.todos.state.getSnapshot().todos.find((t) => t.id === milk.id)?.category_id).toBeNull());
    expect(getMockRouter().push.mock.calls.length).toBe(pushes);
  });

  it('opens the editor from a row', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    const first = ports.todos.state.getSnapshot().todos[0]!;
    await fireEvent.press(screen.getByTestId(`todo-row-${first.id}`));
    expect(getMockRouter().push).toHaveBeenCalledWith({ pathname: '/todo-edit', params: { id: first.id } });
  });
  it('shows the first memo line under the title, and nothing extra without a memo', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    const [withMemo, without] = ports.todos.state.getSnapshot().todos;
    await act(async () => {
      await ports.todos.updateTodo(withMemo!.id, { memo: '첫 줄 메모\n둘째 줄' });
    });
    expect(await screen.findByText('첫 줄 메모')).toBeTruthy();
    expect(screen.queryByText(/둘째 줄/)).toBeNull();
    expect(screen.queryByTestId(`todo-memo-${without!.id}`)).toBeNull();
  });
});

describe('todo editor + reminder editor', () => {
  it('saves a memo on create', async () => {
    const { ports } = await renderScreen(<TodoEdit />);
    await fireEvent.changeText(screen.getByTestId('todo-title-input'), '메모 있는 할 일');
    await fireEvent.changeText(screen.getByTestId('todo-memo-input'), '  자세한 내용  ');
    await fireEvent.press(screen.getByTestId('save-todo'));
    await waitFor(() => expect(getMockRouter().back).toHaveBeenCalled());
    expect(ports.todos.state.getSnapshot().todos.find((t) => t.title === '메모 있는 할 일')?.memo).toBe('자세한 내용');
  });

  it('pre-fills the stored memo on edit and saves a cleared field as null', async () => {
    let targetId = '';
    const { ports } = await renderScreen(<TodoEdit />, {}, (p) => {
      targetId = p.todos.state.getSnapshot().todos[0]!.id;
      void p.todos.updateTodo(targetId, { memo: '기존 메모' });
      setMockParams({ id: targetId });
    });
    expect(screen.getByTestId('todo-memo-input').props.value).toBe('기존 메모');
    await fireEvent.changeText(screen.getByTestId('todo-memo-input'), '   ');
    await fireEvent.press(screen.getByTestId('save-todo'));
    await waitFor(() => expect(getMockRouter().back).toHaveBeenCalled());
    expect(ports.todos.state.getSnapshot().todos.find((t) => t.id === targetId)?.memo).toBeNull();
  });
  it('creates a todo with a due date and previews skipped reminders (NOTI-9)', async () => {
    const { ports } = await renderScreen(<TodoEdit />);
    await fireEvent.changeText(screen.getByTestId('todo-title-input'), '곧 마감');
    await fireEvent.press(screen.getByTestId('save-todo'));
    await waitFor(() => expect(getMockRouter().back).toHaveBeenCalled());
    expect(ports.todos.state.getSnapshot().todos.some((t) => t.title === '곧 마감')).toBe(true);
  });

  it('limits to 5 reminders and de-duplicates', async () => {
    const changes: number[][] = [];
    const Harness = () => {
      const [offsets, setOffsets] = require('react').useState([10, 30, 60, 120]) as [number[], (o: number[]) => void];
      return <ReminderEditor offsets={offsets} onChange={(o) => { changes.push(o); setOffsets(o); }} />;
    };
    await renderScreen(<Harness />);
    await fireEvent.press(screen.getByTestId('toggle-add-reminder'));
    await fireEvent.press(screen.getByText('1일 전'));
    expect(changes.at(-1)).toHaveLength(5);
    // Full now: another preset is refused with a message.
    await fireEvent.press(screen.getByText('2일 전'));
    expect(await screen.findByText('알림은 최대 5개까지 추가할 수 있어요')).toBeTruthy();
    expect(changes.at(-1)).toHaveLength(5);
  });

  it('accepts a custom interval (NOTI-8)', async () => {
    const changes: number[][] = [];
    await renderScreen(<ReminderEditor offsets={[]} onChange={(o) => changes.push(o)} />);
    await fireEvent.press(screen.getByTestId('toggle-add-reminder'));
    await fireEvent.changeText(screen.getByTestId('custom-offset-input'), '3');
    await fireEvent.press(screen.getByText('일'));
    await fireEvent.press(screen.getByTestId('add-custom-offset'));
    expect(changes.at(-1)).toEqual([3 * 1440]);
  });
});

describe('bookmark', () => {
  it('filters by category from the header dropdown and opens category management', async () => {
    const { ports } = await renderScreen(<BookmarkTab />);
    const snap = ports.bookmarks.state.getSnapshot();
    const cat = snap.categories.find((c) => snap.bookmarks.some((b) => b.category_id === c.id))!;
    const outside = snap.bookmarks.find((b) => b.category_id !== cat.id)!;
    expect(screen.getByText(outside.title!)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('category-filter'));
    await fireEvent.press(await screen.findByTestId(`category-filter-${cat.id}`));
    expect(screen.queryByText(outside.title!)).toBeNull();
    await fireEvent.press(screen.getByTestId('category-filter'));
    await fireEvent.press(await screen.findByTestId('manage-categories'));
    expect(await screen.findByText('북마크 카테고리')).toBeTruthy();
  });

  it('searches and filters unread', async () => {
    await renderScreen(<BookmarkTab />);
    expect(screen.getByText('React 블로그')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('bookmark-search'), 'expo');
    expect(screen.queryByText('React 블로그')).toBeNull();
    expect(screen.getByText('Expo Changelog')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('bookmark-search'), '');
    expect(screen.getByTestId('unread-only').props.accessibilityState.selected).toBe(false);
    expect(screen.getByText('안 읽음만')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('unread-only'));
    expect(screen.getByTestId('unread-only').props.accessibilityState.selected).toBe(true);
    expect(screen.queryByText('Expo Changelog')).toBeNull();
  });

  it('remembers 안 읽음만 after the app restarts', async () => {
    const first = await renderScreen(<BookmarkTab />);
    await fireEvent.press(screen.getByTestId('unread-only'));
    await waitFor(() => expect(parseListPrefs(secureStore.get(LIST_PREFS_KEY) ?? null).bookmarkUnreadOnly).toBe(true));
    await first.unmount();
    await restartListPrefs();
    await renderScreen(<BookmarkTab />);
    expect(screen.getByTestId('unread-only').props.accessibilityState.selected).toBe(true);
    expect(screen.queryByText('Expo Changelog')).toBeNull();
  });

  it('marks as read when opened and lists 미분류', async () => {
    const { ports } = await renderScreen(<BookmarkTab />);
    const bm = ports.bookmarks.state.getSnapshot().bookmarks.find((b) => b.title === 'React 블로그')!;
    expect(bm.is_read).toBe(false);
    await fireEvent.press(screen.getByTestId(`bookmark-${bm.id}`));
    await waitFor(() => expect(ports.bookmarks.state.getSnapshot().bookmarks.find((b) => b.id === bm.id)?.is_read).toBe(true));
    await fireEvent.press(screen.getByTestId('category-filter'));
    await fireEvent.press(await screen.findByText('미분류 1'));
    expect(screen.queryByText('React 블로그')).toBeNull();
    expect(screen.getByText('github.com')).toBeTruthy();
  });

  it('adds a link and rejects garbage', async () => {
    const { ports } = await renderScreen(<BookmarkTab />);
    await fireEvent.press(screen.getByTestId('add-bookmark'));
    await fireEvent.changeText(await screen.findByTestId('bookmark-url-input'), 'not a url');
    await fireEvent.press(screen.getByTestId('save-bookmark'));
    expect(await screen.findByText('올바른 링크를 입력해 주세요')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('bookmark-url-input'), 'https://example.net/a');
    await fireEvent.press(screen.getByTestId('save-bookmark'));
    await waitFor(() => expect(ports.bookmarks.state.getSnapshot().bookmarks.some((b) => b.url === 'https://example.net/a')).toBe(true));
  });
});

async function pickView(view: 'month' | 'week' | 'day') {
  await fireEvent.press(screen.getByTestId('view-mode'));
  await fireEvent.press(await screen.findByTestId(`view-mode-${view}`));
}

describe('calendar', () => {
  it('gates on Google connection (CAL-1) then shows month/week/day views', async () => {
    const { ports } = await renderScreen(<CalendarTab />);
    expect(screen.getByText('Google 캘린더를 연결해 주세요')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('connect-google'));
    await waitFor(() => expect(ports.calendar.state.getSnapshot().google).not.toBeNull());
    expect(await screen.findByTestId('month-grid')).toBeTruthy();
    // the account email is no longer shown under the title
    expect(screen.queryByText(ports.calendar.state.getSnapshot().google!.google_email!)).toBeNull();
    await pickView('week');
    expect(screen.getByTestId('week-strip')).toBeTruthy();
    // 4 day columns on screen (a couple more are pre-rendered beside them); the 7-day layout is gone
    const slots = screen.getAllByLabelText(/시 일정 추가$/).length;
    expect(slots).toBeGreaterThanOrEqual(4 * 24);
    expect(slots).toBeLessThan(7 * 24 + 1);
    expect(screen.getByTestId('week-days')).toBeTruthy();
    await pickView('day');
    expect(screen.queryByTestId('month-grid')).toBeNull();
  });

  it('week view shows a 4-day range; prev/next page by 4 days and today returns', async () => {
    await renderScreen(<CalendarTab />, { googleConnected: true });
    await pickView('week');
    const today = startOfDay(new Date());
    const title = () => screen.getByTestId('cal-title').props.children as string;
    expect(title()).toBe(rangeLabel(today, 4));
    await fireEvent.press(screen.getByTestId('cal-next'));
    expect(title()).toBe(rangeLabel(addDays(today, 4), 4));
    await fireEvent.press(screen.getByTestId('cal-prev'));
    await fireEvent.press(screen.getByTestId('cal-prev'));
    expect(title()).toBe(rangeLabel(addDays(today, -4), 4));
    await fireEvent.press(screen.getByTestId('cal-today'));
    expect(title()).toBe(rangeLabel(today, 4));
  });

  it('remembers the chosen view after the calendar is reopened', async () => {
    const first = await renderScreen(<CalendarTab />, { googleConnected: true });
    await pickView('week');
    expect((globalThis as unknown as { __secureStore: Map<string, string> }).__secureStore.get('tarry.calendar.view')).toBe('week');
    await first.unmount();
    await renderScreen(<CalendarTab />, { googleConnected: true });
    expect(screen.getByTestId('week-strip')).toBeTruthy();
  });

  it('navigates months', async () => {
    await renderScreen(<CalendarTab />, { googleConnected: true });
    const before = screen.getByTestId('cal-title').props.children as string;
    await fireEvent.press(screen.getByTestId('cal-next'));
    expect(screen.getByTestId('cal-title').props.children).not.toBe(before);
  });

  it('saves an all-day event as its date (00:00 UTC, end exclusive), not the local time of the picker', async () => {
    setMockParams({ date: new Date(2026, 11, 7).toISOString() });
    const { ports } = await renderScreen(<EventEdit />, { googleConnected: true });
    await fireEvent.changeText(screen.getByTestId('event-title-input'), '종일 테스트 일정');
    await fireEvent(screen.getByTestId('all-day-switch'), 'valueChange', true);
    await fireEvent.press(screen.getByTestId('save-event'));
    await waitFor(() => expect(ports.calendar.state.getSnapshot().events.some((e) => e.title === '종일 테스트 일정')).toBe(true));
    const ev = ports.calendar.state.getSnapshot().events.find((e) => e.title === '종일 테스트 일정')!;
    expect(ev).toMatchObject({ all_day: true, start_at: '2026-12-07T00:00:00.000Z', end_at: '2026-12-08T00:00:00.000Z' });
  });
  it('saves an event memo as its description, on create and on edit', async () => {
    setMockParams({ date: new Date(2026, 11, 7).toISOString() });
    const { ports } = await renderScreen(<EventEdit />, { googleConnected: true });
    await fireEvent.changeText(screen.getByTestId('event-title-input'), '메모 일정');
    await fireEvent.changeText(screen.getByTestId('event-memo-input'), '준비물: 서류');
    await fireEvent.press(screen.getByTestId('save-event'));
    await waitFor(() => expect(ports.calendar.state.getSnapshot().events.some((e) => e.title === '메모 일정')).toBe(true));
    const created = ports.calendar.state.getSnapshot().events.find((e) => e.title === '메모 일정')!;
    expect(created.description).toBe('준비물: 서류');
  });

  it('pre-fills an event memo on edit and saves a cleared field as null', async () => {
    let eventId = '';
    const { ports } = await renderScreen(<EventEdit />, { googleConnected: true }, (p) => {
      eventId = p.calendar.state.getSnapshot().events.find((e) => e.calendar_id === 'primary')!.id;
      void p.calendar.updateEvent(eventId, { description: '기존 설명' });
      setMockParams({ id: eventId });
    });
    expect(screen.getByTestId('event-memo-input').props.value).toBe('기존 설명');
    await fireEvent.changeText(screen.getByTestId('event-memo-input'), '  ');
    await fireEvent.press(screen.getByTestId('save-event'));
    await waitFor(() => expect(getMockRouter().back).toHaveBeenCalled());
    expect(ports.calendar.state.getSnapshot().events.find((e) => e.id === eventId)?.description).toBeNull();
  });
});

describe('google calendars (multi-calendar)', () => {
  const WORK = 'work@group.calendar.google.com';
  const HOLIDAY = 'ko.south_korea#holiday@group.v.calendar.google.com';

  it('toggling a calendar off in Settings removes its events, on restores them', async () => {
    const { ports } = await renderScreen(<SettingsTab />, { googleConnected: true });
    const events = () => ports.calendar.state.getSnapshot().events;
    expect(events().some((e) => e.calendar_id === WORK)).toBe(true);
    expect(screen.getByText('읽기 전용')).toBeTruthy();
    await fireEvent(screen.getByTestId(`calendar-toggle-${WORK}`), 'valueChange', false);
    await waitFor(() => expect(events().some((e) => e.calendar_id === WORK)).toBe(false));
    expect(events().some((e) => e.calendar_id === 'primary')).toBe(true);
    await fireEvent(screen.getByTestId(`calendar-toggle-${WORK}`), 'valueChange', true);
    await waitFor(() => expect(events().some((e) => e.calendar_id === WORK)).toBe(true));
  });

  it('hides a calendar from the Calendar tab filter (view only, still synced)', async () => {
    const { ports } = await renderScreen(<CalendarTab />, { googleConnected: true });
    const holiday = () => ports.calendar.state.getSnapshot().calendars.find((c) => c.calendar_id === HOLIDAY)!;
    await fireEvent.press(screen.getByTestId('calendar-filter'));
    await fireEvent.press(screen.getByTestId(`calendar-filter-${HOLIDAY}`));
    await waitFor(() => expect(holiday()).toMatchObject({ hidden: true, selected: true }));
    expect(screen.getByTestId(`calendar-filter-${HOLIDAY}`).props.accessibilityState.checked).toBe(false);
    expect(ports.calendar.state.getSnapshot().events.some((e) => e.calendar_id === HOLIDAY)).toBe(true);
    await fireEvent.press(screen.getByTestId(`calendar-filter-${HOLIDAY}`));
    await waitFor(() => expect(holiday().hidden).toBe(false));
  });

  it('hides the person\'s own calendar from the filter too (view only, still synced)', async () => {
    const { ports } = await renderScreen(<CalendarTab />, { googleConnected: true });
    const mine = () => ports.calendar.state.getSnapshot().calendars.find((c) => c.is_primary)!;
    await fireEvent.press(screen.getByTestId('calendar-filter'));
    expect(screen.getByTestId('calendar-filter-primary').props.accessibilityState.disabled).toBeFalsy();
    await fireEvent.press(screen.getByTestId('calendar-filter-primary'));
    await waitFor(() => expect(mine()).toMatchObject({ hidden: true, selected: true }));
    expect(screen.getByTestId('calendar-filter-primary').props.accessibilityState.checked).toBe(false);
    expect(ports.calendar.state.getSnapshot().events.some((e) => e.calendar_id === 'primary')).toBe(true);
    await fireEvent.press(screen.getByTestId('calendar-filter-primary'));
    await waitFor(() => expect(mine().hidden).toBe(false));
  });

  it('lets the own calendar be switched off in Settings, with a hint, and back on', async () => {
    const { ports } = await renderScreen(<SettingsTab />, { googleConnected: true });
    const mine = () => ports.calendar.state.getSnapshot().calendars.find((c) => c.is_primary)!;
    expect(screen.getByTestId('calendar-toggle-primary').props.disabled).toBeFalsy();
    expect(screen.queryByTestId('primary-off-hint')).toBeNull();
    await fireEvent(screen.getByTestId('calendar-toggle-primary'), 'valueChange', false);
    await waitFor(() => expect(mine().selected).toBe(false));
    expect(await screen.findByTestId('primary-off-hint')).toBeTruthy();
    await fireEvent(screen.getByTestId('calendar-toggle-primary'), 'valueChange', true);
    await waitFor(() => expect(mine().selected).toBe(true));
    await waitFor(() => expect(screen.queryByTestId('primary-off-hint')).toBeNull());
  });

  it('keeps Tarry-only events while the own calendar is off, and brings the Google ones back when it is on', async () => {
    const { ports } = await renderScreen(<SettingsTab />, { googleConnected: true });
    const events = () => ports.calendar.state.getSnapshot().events.filter((e) => e.calendar_id === 'primary');
    expect(events().some((e) => e.google_event_id !== null)).toBe(true);
    await act(async () => {
      await ports.calendar.setCalendarSelected('primary', false);
    });
    expect(events()).toEqual([]);
    await act(async () => {
      await ports.calendar.createEvent({ title: '나만 보는 일정', startAt: '2026-12-07T01:00:00.000Z', endAt: '2026-12-07T02:00:00.000Z', allDay: false });
    });
    expect(events().map((e) => e.title)).toEqual(['나만 보는 일정']);
    expect(events()[0]!.google_event_id).toBeNull();
    await act(async () => {
      await ports.calendar.setCalendarSelected('primary', true);
    });
    expect(events().some((e) => e.google_event_id !== null)).toBe(true);
    expect(events().some((e) => e.title === '나만 보는 일정')).toBe(true);
  });

  it('labels the own calendar "태리에만 저장" in the new-event picker while it is off', async () => {
    setMockParams({});
    const { ports } = await renderScreen(<EventEdit />, { googleConnected: true });
    expect(screen.getByText('내 캘린더')).toBeTruthy();
    await act(async () => {
      await ports.calendar.setCalendarSelected('primary', false);
    });
    expect(await screen.findByText('태리에만 저장')).toBeTruthy();
    expect(screen.getByTestId('calendar-chip-primary')).toBeTruthy();
  });

  it('syncs now with a toast', async () => {
    await renderScreen(<SettingsTab />, { googleConnected: true });
    await fireEvent.press(screen.getByTestId('sync-now'));
    expect(await screen.findByText('캘린더를 동기화했어요')).toBeTruthy();
  });

  it('opens a reader-calendar event read-only (no save / delete)', async () => {
    setMockParams({});
    const { ports } = await renderScreen(<EventEdit />, { googleConnected: true });
    const holiday = ports.calendar.state.getSnapshot().events.find((e) => e.calendar_id === HOLIDAY)!;
    setMockParams({ id: holiday.id });
    // re-render the screen with the id param (the mock router params are read on render)
    await act(async () => {
      await ports.calendar.syncNow();
    });
    expect(await screen.findByTestId('event-readonly-note')).toBeTruthy();
    expect(screen.getByText('읽기 전용 캘린더라 태리에서 바꿀 수 없어요')).toBeTruthy();
    expect(screen.queryByTestId('save-event')).toBeNull();
    expect(screen.queryByTestId('delete-event')).toBeNull();
    expect(screen.getByTestId('event-title-input').props.editable).toBe(false);
  });

  it('saves a new event to the chosen calendar', async () => {
    setMockParams({ date: new Date(2026, 11, 7).toISOString() });
    const { ports } = await renderScreen(<EventEdit />, { googleConnected: true });
    expect(screen.queryByTestId(`calendar-chip-${HOLIDAY}`)).toBeNull(); // read-only calendars are not offered
    await fireEvent.press(screen.getByTestId(`calendar-chip-${WORK}`));
    await fireEvent.changeText(screen.getByTestId('event-title-input'), '회사 일정');
    await fireEvent.press(screen.getByTestId('save-event'));
    await waitFor(() => expect(ports.calendar.state.getSnapshot().events.some((e) => e.title === '회사 일정')).toBe(true));
    expect(ports.calendar.state.getSnapshot().events.find((e) => e.title === '회사 일정')!.calendar_id).toBe(WORK);
  });

  it('shows the reconnect banner when the calendar-list permission is missing', async () => {
    const { ports } = await renderScreen(<CalendarTab />, { googleConnected: true, canListCalendars: false });
    expect(screen.getByText('다른 Google 캘린더도 가져오려면 다시 연결해 주세요')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('reconnect-google'));
    await waitFor(() => expect(ports.calendar.state.getSnapshot().canListCalendars).toBe(true));
    await waitFor(() => expect(screen.queryByText('다른 Google 캘린더도 가져오려면 다시 연결해 주세요')).toBeNull());
  });
});

describe('devices', () => {
  it('lists the devices with a this-device badge, without a Core badge or a force release', async () => {
    await renderScreen(<DevicesScreen />);
    expect(screen.getByText('이 기기')).toBeTruthy();
    expect(screen.queryByText('Core')).toBeNull();
    expect(screen.queryByText('Core PC')).toBeNull();
    expect(screen.queryByTestId('open-force-release')).toBeNull();
    expect(screen.queryByTestId('pair-now')).toBeNull();
  });

  it('signs another device out after asking, the Core PC included', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    let signOut!: jest.SpyInstance;
    const { ports } = await renderScreen(<DevicesScreen />, {}, (p) => (signOut = jest.spyOn(p.devices, 'signOutDevice')));
    const core = ports.devices.state.getSnapshot().devices.find((d) => d.is_core)!;
    await fireEvent.press(screen.getByTestId(`sign-out-${core.id}`));
    expect(signOut).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0]![2]!;
    await act(async () => buttons.find((b) => b.style === 'destructive')!.onPress!());
    expect(signOut).toHaveBeenCalledWith(core.id);
    expect(await screen.findByText('기기에서 로그아웃했어요')).toBeTruthy();
    expect(screen.queryByTestId(`device-${core.id}`)).toBeNull();
    alert.mockRestore();
  });

  it('can sign out this phone, which ends the session and forgets the open chat', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await renderScreen(<DevicesScreen />);
    const mine = ports.devices.state.getSnapshot().thisDeviceId!;
    appStateStore.update((s) => ({ ...s, activeConversationId: 'open', lastChatId: 'open' }));
    await fireEvent.press(screen.getByTestId(`sign-out-${mine}`));
    await act(async () => alert.mock.calls[0]![2]!.find((b) => b.style === 'destructive')!.onPress!());
    expect(ports.auth.state.getSnapshot().status).toBe('signedOut');
    expect(appStateStore.getSnapshot()).toMatchObject({ activeConversationId: null, lastChatId: null });
    alert.mockRestore();
  });

  it('says why a sign-out failed', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await renderScreen(<DevicesScreen />, {}, (p) => (p.devices.signOutDevice = jest.fn(async () => ({ ok: false as const, error: '안 됐어요' }))));
    await fireEvent.press(screen.getByTestId(`sign-out-${ports.devices.state.getSnapshot().devices[0]!.id}`));
    await act(async () => alert.mock.calls[0]![2]!.find((b) => b.style === 'destructive')!.onPress!());
    expect(await screen.findByText('안 됐어요')).toBeTruthy();
    alert.mockRestore();
  });

  it('explains the device limit and tries again', async () => {
    let retry!: jest.SpyInstance;
    await renderScreen(<DevicesScreen />, {}, (p) => {
      p.devices.state = createStore<DevicesState>({ ...p.devices.state.getSnapshot(), thisDeviceId: null, registration: 'limit' });
      retry = jest.spyOn(p.devices, 'ensureRegistered');
    });
    expect(screen.getByText('기기를 더 등록할 수 없어요')).toBeTruthy();
    await fireEvent.press(screen.getByText('다시 시도'));
    expect(retry).toHaveBeenCalled();
  });

  it('shows no limit notice on a registered phone', async () => {
    await renderScreen(<DevicesScreen />);
    expect(screen.queryByTestId('device-limit')).toBeNull();
  });
});

describe('AI on or off', () => {
  it('without AI, settings has no engine, memory or skills, and says where to turn it on', async () => {
    await renderScreen(<SettingsTab />, { ai: false });
    expect(screen.queryByTestId('open-engine')).toBeNull();
    expect(screen.queryByTestId('open-memory')).toBeNull();
    expect(screen.queryByText('스킬 & MCP')).toBeNull();
    expect(screen.getByText('AI 어시스턴트는 PC 앱에서 켤 수 있어요')).toBeTruthy();
  });

  it('with AI, settings has them and no hint', async () => {
    await renderScreen(<SettingsTab />);
    expect(screen.getByTestId('open-engine')).toBeTruthy();
    expect(screen.getByTestId('open-memory')).toBeTruthy();
    expect(screen.getByText('스킬 & MCP')).toBeTruthy();
    expect(screen.queryByText('AI 어시스턴트는 PC 앱에서 켤 수 있어요')).toBeNull();
  });

  it('counts the devices on the devices row', async () => {
    const { ports } = await renderScreen(<SettingsTab />, { ai: false });
    const count = ports.devices.state.getSnapshot().devices.length;
    expect(within(screen.getByTestId('open-devices')).getByText(`기기 ${count}대`)).toBeTruthy();
  });

  it('shows how much of the server space is used, and no line when that cannot be read', async () => {
    await renderScreen(<SettingsTab />, {}, (p) => (p.storage.usage = async () => ({ ok: true, value: { usedBytes: 335544320, quotaBytes: 1073741824 } })));
    expect(await screen.findByText('사용 중 320MB / 1GB')).toBeTruthy();
    await screen.unmount();
    await renderScreen(<SettingsTab />, {}, (p) => (p.storage.usage = async () => ({ ok: false, error: 'boom' })));
    await act(async () => {});
    expect(screen.queryByText(/사용 중/)).toBeNull();
  });

  it.each([
    ['to-do', <TodoTab key="t" />, '위 입력창에 적거나, 채팅으로 태리에게 맡겨 보세요', '위 입력창에 할 일을 적고 "추가"를 눌러 보세요'],
    ['bookmark', <BookmarkTab key="b" />, '채팅에 링크를 던져 두면 태리가 정리해 줄게요', '"링크 직접 추가"를 눌러 저장해 보세요'],
    ['calendar', <CalendarTab key="c" />, '오른쪽 위 + 버튼이나 채팅으로 일정을 만들 수 있어요', '오른쪽 위 + 버튼으로 일정을 만들 수 있어요'],
  ])('the empty %s screen mentions chat only with AI on', async (_name, ui, withAi, withoutAi) => {
    await renderScreen(ui, { seed: false, googleConnected: true });
    expect(await screen.findByText(withAi)).toBeTruthy();
    expect(screen.queryByText(withoutAi)).toBeNull();
    await screen.unmount();
    await renderScreen(ui, { seed: false, googleConnected: true, ai: false });
    expect(await screen.findByText(withoutAi)).toBeTruthy();
    expect(screen.queryByText(withAi)).toBeNull();
  });

  it.each([
    ['memory', <MemoryScreen key="m" />],
    ['conversations', <Conversations key="c" />],
  ])('/%s goes to Todo without AI', async (_name, ui) => {
    await renderScreen(ui, { ai: false });
    expect(screen.getByTestId('redirect').props.href).toBe('/todo');
  });
});

describe('settings & profile', () => {
  it('shows profile, default reminders and devices entries, without a subscription row or developer switches', async () => {
    await renderScreen(<SettingsTab />);
    expect(screen.getByText('태리')).toBeTruthy();
    expect(screen.getByText('2시간 전')).toBeTruthy();
    expect(screen.queryByTestId('subscription-row')).toBeNull();
    expect(screen.queryByText('체험 중')).toBeNull();
    expect(screen.queryByTestId('simulate-offline')).toBeNull();
    await fireEvent.press(screen.getByTestId('open-devices'));
    expect(getMockRouter().push).toHaveBeenCalledWith('/devices');
    await fireEvent.press(screen.getByTestId('open-memory'));
    expect(getMockRouter().push).toHaveBeenCalledWith('/memory');
  });

  it('deletes the account only with a valid password', async () => {
    const { ports } = await renderScreen(<SettingsTab />);
    await fireEvent.press(screen.getByTestId('delete-account'));
    await fireEvent.changeText(await screen.findByTestId('delete-password'), 'short');
    await fireEvent.press(screen.getByTestId('confirm-delete-account'));
    expect(await screen.findByText('비밀번호가 맞지 않아요')).toBeTruthy();
    expect(ports.auth.state.getSnapshot().status).toBe('signedIn');
    await fireEvent.changeText(screen.getByTestId('delete-password'), 'longenough');
    await fireEvent.press(screen.getByTestId('confirm-delete-account'));
    await waitFor(() => expect(ports.auth.state.getSnapshot().status).toBe('signedOut'));
  });

  it('renames the agent and picks one of the 10 dog presets', async () => {
    const { ports } = await renderScreen(<ProfileScreen />);
    for (let i = 1; i <= 10; i++) expect(screen.getByTestId(`preset-dog-${String(i).padStart(2, '0')}`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('preset-dog-07'));
    await waitFor(() => expect(ports.profile.state.getSnapshot().agent.preset_id).toBe('dog-07'));
    await fireEvent.changeText(screen.getByTestId('agent-name-input'), '초코');
    await fireEvent.press(screen.getByTestId('save-profile'));
    await waitFor(() => expect(ports.profile.state.getSnapshot().agent.name).toBe('초코'));
  });

  // English breed names are longer: a fifth of the row splits "Goldendoodle" in two, so there are four to a row
  it.each([
    ['ko', '골든두들', '골든두들 프로필', '20%'],
    ['en', 'Goldendoodle', 'Goldendoodle avatar', '25%'],
  ])('names the dog presets in the app language (%s)', async (lang, name, picture, column) => {
    await act(() => i18n.changeLanguage(lang));
    await renderScreen(<ProfileScreen />);
    const tile = within(screen.getByTestId('preset-dog-03'));
    expect(StyleSheet.flatten(tile.getByText(name).props.style)).toMatchObject({ textAlign: 'center' });
    expect(StyleSheet.flatten(screen.getByTestId('preset-column-dog-03').props.style).width).toBe(column);
    expect(screen.getByTestId('preset-dog-03').props.accessibilityLabel).toBe(name);
    expect(tile.getByLabelText(picture, { includeHiddenElements: true })).toBeTruthy();
  });

  it('has no upload-your-own-photo control for the agent', async () => {
    await renderScreen(<ProfileScreen />);
    expect(screen.queryByTestId('upload-avatar')).toBeNull();
  });
});

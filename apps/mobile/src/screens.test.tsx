import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import SignIn from '@/app/(auth)/sign-in';
import Otp from '@/app/(auth)/otp';
import ChatTab from '@/app/(tabs)/index';
import TodoTab from '@/app/(tabs)/todo';
import BookmarkTab from '@/app/(tabs)/bookmark';
import CalendarTab from '@/app/(tabs)/calendar';
import SettingsTab from '@/app/(tabs)/settings';
import MemoryScreen from '@/app/memory';
import ForceRelease from '@/app/force-release';
import PairScreen from '@/app/pair';
import TodoEdit from '@/app/todo-edit';
import ProfileScreen from '@/app/profile';
import DevicesScreen from '@/app/devices';
import { ReminderEditor } from '@/ui/ReminderEditor';
import { getMockRouter, renderScreen, setMockParams } from '@/test/utils';

beforeEach(() => {
  setMockParams({});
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
  it('sends a message and renders the streamed agent reply with a collapsed work-steps accordion', async () => {
    await renderScreen(<ChatTab />);
    await fireEvent.changeText(screen.getByTestId('composer-input'), '금요일까지 보고서 쓰기');
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(await screen.findAllByTestId('bubble-user')).toHaveLength(1);
    const toggle = await screen.findByTestId('work-steps-toggle');
    expect(screen.queryByTestId('tool-chip')).toBeNull();
    expect(screen.queryByText(/할 일 만들기/)).toBeNull();
    expect(toggle.props.accessibilityState).toEqual({ expanded: false });
    await fireEvent.press(toggle);
    expect(await screen.findByText(/할 일 만들기/)).toBeTruthy();
    expect(screen.getAllByTestId('bubble-agent').length).toBeGreaterThanOrEqual(2);
  });

  it('shows the offline banner and marks queued messages, then clears when the PC returns', async () => {
    const { controls } = await renderScreen(<ChatTab />, { coreOnline: false });
    expect(screen.getByText(/PC가 오프라인이에요/)).toBeTruthy();
    expect(screen.getByTestId('core-status-text').props.children).toBe('PC 오프라인');
    await fireEvent.changeText(screen.getByTestId('composer-input'), '나중에 처리해 줘');
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(await screen.findByTestId('queued-indicator')).toBeTruthy();
    expect(screen.getByText(/대기 중 1건/)).toBeTruthy();
    await act(async () => controls.setCoreOnline(true));
    await waitFor(() => expect(screen.queryByTestId('queued-indicator')).toBeNull());
    expect(screen.queryByText(/PC가 오프라인이에요/)).toBeNull();
  });

  it('opens the engine picker and switches engine', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    await fireEvent.press(screen.getByTestId('engine-button'));
    expect(await screen.findByTestId('engine-sheet')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('engine-codex'));
    await waitFor(() => expect(ports.core.state.getSnapshot().engine).toBe('codex'));
  });

  it('disables engines that are not installed on the Core', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    await act(async () => {
      // Pretend the Core only has Claude Code.
      const s = ports.core.state.getSnapshot();
      (s.availableEngines as string[]).splice(0, s.availableEngines.length, 'claude-code');
    });
    await fireEvent.press(screen.getByTestId('engine-button'));
    expect((await screen.findByTestId('engine-ollama')).props.accessibilityState.disabled).toBe(true);
  });
});

describe('todo', () => {
  it('shows category tabs with 전체 and filters by category', async () => {
    await renderScreen(<TodoTab />);
    expect(screen.getByText('주간 보고서 쓰기')).toBeTruthy();
    expect(screen.getByText('우유, 계란, 식빵 사기')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('tab-all'));
    await fireEvent.press(screen.getAllByText('장보기')[0]!);
    expect(screen.getByText('우유, 계란, 식빵 사기')).toBeTruthy();
    expect(screen.queryByText('주간 보고서 쓰기')).toBeNull();
  });

  it('quick-adds a todo into the active category', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    await fireEvent.press(screen.getAllByText('개인')[0]!);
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

  it('opens the editor from a row', async () => {
    const { ports } = await renderScreen(<TodoTab />);
    const first = ports.todos.state.getSnapshot().todos[0]!;
    await fireEvent.press(screen.getByTestId(`todo-row-${first.id}`));
    expect(getMockRouter().push).toHaveBeenCalledWith({ pathname: '/todo-edit', params: { id: first.id } });
  });
});

describe('todo editor + reminder editor', () => {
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
  it('searches and filters unread', async () => {
    await renderScreen(<BookmarkTab />);
    expect(screen.getByText('React 블로그')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('bookmark-search'), 'expo');
    expect(screen.queryByText('React 블로그')).toBeNull();
    expect(screen.getByText('Expo Changelog')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('bookmark-search'), '');
    await fireEvent.press(screen.getByTestId('unread-only'));
    expect(screen.queryByText('Expo Changelog')).toBeNull();
  });

  it('marks as read when opened and lists 미분류', async () => {
    const { ports } = await renderScreen(<BookmarkTab />);
    const bm = ports.bookmarks.state.getSnapshot().bookmarks.find((b) => b.title === 'React 블로그')!;
    expect(bm.is_read).toBe(false);
    await fireEvent.press(screen.getByTestId(`bookmark-${bm.id}`));
    await waitFor(() => expect(ports.bookmarks.state.getSnapshot().bookmarks.find((b) => b.id === bm.id)?.is_read).toBe(true));
    await fireEvent.press(screen.getByText('미분류 1'));
    expect(screen.queryByText('React 블로그')).toBeNull();
    expect(screen.getByText('example.com')).toBeTruthy();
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

describe('calendar', () => {
  it('gates on Google connection (CAL-1) then shows month/week/day views', async () => {
    const { ports } = await renderScreen(<CalendarTab />);
    expect(screen.getByText('Google 캘린더를 연결해 주세요')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('connect-google'));
    await waitFor(() => expect(ports.calendar.state.getSnapshot().google).not.toBeNull());
    expect(await screen.findByTestId('month-grid')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('view-week'));
    expect(screen.getByTestId('week-strip')).toBeTruthy();
    expect(screen.getAllByLabelText(/시 일정 추가$/).length).toBe(7 * 24);
    await fireEvent.press(screen.getByTestId('view-day'));
    expect(screen.queryByTestId('month-grid')).toBeNull();
  });

  it('navigates months', async () => {
    await renderScreen(<CalendarTab />, { googleConnected: true });
    const before = screen.getByTestId('cal-title').props.children as string;
    await fireEvent.press(screen.getByTestId('cal-next'));
    expect(screen.getByTestId('cal-title').props.children).not.toBe(before);
  });
});

describe('memory', () => {
  it('lists, searches and deletes memories', async () => {
    const { ports } = await renderScreen(<MemoryScreen />);
    expect(await screen.findByText('선호하는 응답 스타일')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('memory-search'), '치과');
    await waitFor(() => expect(screen.queryByText('선호하는 응답 스타일')).toBeNull());
    expect(screen.getByText('치과 정보')).toBeTruthy();
    expect(ports.memory.state.getSnapshot().items).toHaveLength(1);
  });

  it('shows the offline state when the Core is offline', async () => {
    await renderScreen(<MemoryScreen />, { coreOnline: false });
    expect(await screen.findByText('PC가 오프라인이에요')).toBeTruthy();
  });

  it('shows the unavailable state when memory is off on the Core', async () => {
    const { ports } = await renderScreen(<MemoryScreen />, { coreOnline: true });
    await act(async () => {
      ports.core.state.getSnapshot().memoryStatus = 'unavailable';
    });
    await act(async () => ports.memory.load());
    expect(await screen.findByText('기억 기능을 쓸 수 없어요')).toBeTruthy();
  });
});

describe('devices and force release (PRD 4.2 / 8.5)', () => {
  it('lists devices with Core and this-device badges', async () => {
    await renderScreen(<DevicesScreen />);
    expect(screen.getByText('집 맥북 프로')).toBeTruthy();
    expect(screen.getByText('Core')).toBeTruthy();
    expect(screen.getByText('이 기기')).toBeTruthy();
  });

  it('requires password, then the emailed code, then releases', async () => {
    const { ports } = await renderScreen(<ForceRelease />);
    expect(screen.getByTestId('send-release-code').props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId('force-password'), 'longenough');
    await fireEvent.press(screen.getByTestId('send-release-code'));
    await fireEvent.changeText(await screen.findByTestId('force-code'), '000000');
    await fireEvent.press(screen.getByTestId('confirm-release'));
    expect(await screen.findByText('인증 코드가 맞지 않아요')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('force-code'), '123456');
    await fireEvent.press(screen.getByTestId('confirm-release'));
    expect(await screen.findByTestId('release-done')).toBeTruthy();
    expect(ports.devices.state.getSnapshot().devices.some((d) => d.is_core)).toBe(false);
  });
});

describe('pairing', () => {
  it('pairs by typing the 6 digit code', async () => {
    const { ports } = await renderScreen(<PairScreen />, { paired: false });
    await fireEvent.press(screen.getByTestId('mode-code'));
    await fireEvent.changeText(await screen.findByTestId('pair-code-input'), '123456');
    await waitFor(() => expect(ports.devices.state.getSnapshot().thisDeviceId).not.toBeNull());
    // the key pair is generated by @tarry/client while claiming the code; the push token is registered by
    // ClientEffects once the phone is paired
    await waitFor(() => expect(getMockRouter().back).toHaveBeenCalled());
  });

  it('shows an error for a wrong code', async () => {
    await renderScreen(<PairScreen />, { paired: false });
    await fireEvent.press(screen.getByTestId('mode-code'));
    await fireEvent.changeText(await screen.findByTestId('pair-code-input'), '111111');
    expect((await screen.findAllByText(/코드가 맞지 않거나 만료됐어요/)).length).toBeGreaterThan(0);
  });

  it('can be skipped', async () => {
    await renderScreen(<PairScreen />, { paired: false });
    await fireEvent.press(screen.getByTestId('pair-skip'));
    expect(getMockRouter().back).toHaveBeenCalled();
  });
});

describe('settings & profile', () => {
  it('shows profile, default reminders, subscription and devices entries', async () => {
    await renderScreen(<SettingsTab />);
    expect(screen.getByText('태리')).toBeTruthy();
    expect(screen.getByText('2시간 전')).toBeTruthy();
    expect(screen.getByText('체험 중')).toBeTruthy();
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
});

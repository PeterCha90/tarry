import { act, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { Bookmark, CalendarEvent, FileTransfer, Reminder, Todo } from '@tarry/shared';
import { describe, expect, it, vi } from 'vitest';
import { filterTodos } from './components/tarry.js';
import { createMemoryProvider } from './provider.js';
import { renderComponent } from './test/helpers.js';

const U = '00000000-0000-4000-8000-000000000000';
const base = { user_id: U, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' };
const todo = (over: Partial<Todo> = {}): Todo => ({ ...base, id: 't1', category_id: null, title: '우유 사기', due_at: null, done: false, done_at: null, ...over });
const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  ...base,
  id: 'e1',
  google_event_id: null,
  calendar_id: 'primary',
  title: '팀 회의',
  description: null,
  location: '3층 회의실',
  all_day: false,
  start_at: '2026-12-05T01:00:00Z',
  end_at: '2026-12-05T02:00:00Z',
  synced_at: null,
  ...over,
});
const bookmark = (over: Partial<Bookmark> = {}): Bookmark => ({
  ...base,
  id: 'b1',
  category_id: null,
  url: 'https://example.com/post',
  title: '좋은 글',
  description: null,
  thumbnail: null,
  is_read: false,
  ...over,
});

describe('Tarry cards without a provider', () => {
  it.each(['TodoCard', 'EventCard', 'BookmarkCard'])('%s shows a notice instead of failing', (name) => {
    const extra = { TodoCard: { todoId: 't1' }, EventCard: { eventId: 'e1' }, BookmarkCard: { bookmarkId: 'b1' } }[name]!;
    renderComponent({ component: name, ...extra });
    expect(screen.getByRole('note')).toHaveTextContent('불러올 수 없어요');
  });
});

describe('TodoCard', () => {
  it('shows live data and re-renders when the provider notifies', () => {
    const provider = createMemoryProvider({ todos: [todo()] });
    renderComponent({ component: 'TodoCard', todoId: 't1' }, [], undefined, { provider });
    expect(screen.getByText('우유 사기')).toBeInTheDocument();
    act(() => provider.set({ todos: [todo({ title: '우유와 빵 사기', done: true })] }));
    expect(screen.getByText('우유와 빵 사기')).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeChecked();
  });

  it('shows a notice when the todo no longer exists', () => {
    const provider = createMemoryProvider({ todos: [] });
    renderComponent({ component: 'TodoCard', todoId: 'gone' }, [], undefined, { provider });
    expect(screen.getByRole('note')).toHaveTextContent('찾을 수 없어요');
  });

  it('toggling raises the local todo.toggle action (the app owns the write)', async () => {
    const provider = createMemoryProvider({ todos: [todo()] });
    const { onAction } = renderComponent({ component: 'TodoCard', todoId: 't1' }, [], undefined, { provider });
    await userEvent.click(screen.getByRole('checkbox', { name: '우유 사기 완료' }));
    const [action, ev] = onAction.mock.calls[0]!;
    expect(action.event).toEqual({ name: 'todo.toggle', context: { todoId: 't1' } });
    expect(ev.classification).toEqual({ target: 'local' });
    // The card reflects data, not clicks: still unchecked until the provider says otherwise.
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it('flags overdue todos and shows category', () => {
    const provider = createMemoryProvider({
      todos: [todo({ due_at: '2020-01-01T00:00:00Z', category_id: 'c1' })],
      categories: [{ ...base, id: 'c1', name: '업무', sort_order: 0 }],
    });
    renderComponent({ component: 'TodoCard', todoId: 't1' }, [], undefined, { provider });
    expect(screen.getByText('업무')).toBeInTheDocument();
    expect(screen.getByText('이미 마감이 지났어요')).toHaveClass('a2-tone-danger');
  });

  it('edits the due date only when the provider supports it', async () => {
    const setTodoDueAt = vi.fn();
    const provider = { ...createMemoryProvider({ todos: [todo()] }), setTodoDueAt };
    renderComponent({ component: 'TodoCard', todoId: 't1' }, [], undefined, { provider });
    const input = screen.getByLabelText('우유 사기 마감일 수정');
    await userEvent.type(input, '2026-12-25T09:30');
    expect(setTodoDueAt).toHaveBeenLastCalledWith('t1', new Date('2026-12-25T09:30').toISOString());
  });

  it('has no due-date editor for a read-only provider', () => {
    const provider = createMemoryProvider({ todos: [todo()] });
    renderComponent({ component: 'TodoCard', todoId: 't1' }, [], undefined, { provider });
    expect(screen.queryByLabelText('우유 사기 마감일 수정')).toBeNull();
  });
});

describe('TodoList', () => {
  const now = Date.parse('2026-12-05T12:00:00');
  const todos = [
    todo({ id: 'a', title: '오늘 것', due_at: new Date('2026-12-05T18:00:00').toISOString() }),
    todo({ id: 'b', title: '지난 것', due_at: new Date('2026-12-01T09:00:00').toISOString() }),
    todo({ id: 'c', title: '다음 주', due_at: new Date('2026-12-20T09:00:00').toISOString() }),
    todo({ id: 'd', title: '끝낸 것', done: true, due_at: new Date('2026-12-02T09:00:00').toISOString() }),
    todo({ id: 'e', title: '기한 없음' }),
    todo({ id: 'f', title: '내일', due_at: new Date('2026-12-06T09:00:00').toISOString() }),
  ];

  it('filterTodos: today / overdue / week / all, open first then by due date', () => {
    expect(filterTodos(todos, 'today', now).map((t) => t.id)).toEqual(['a']);
    expect(filterTodos(todos, 'overdue', now).map((t) => t.id)).toEqual(['b']);
    expect(filterTodos(todos, 'week', now).map((t) => t.id)).toEqual(['a', 'f']);
    expect(filterTodos(todos, 'all', now).map((t) => t.id)).toEqual(['b', 'a', 'f', 'c', 'e', 'd']);
  });

  it('renders the list, honours limit and category', () => {
    const provider = createMemoryProvider({ todos: [todo({ id: 'x', title: 'X', category_id: 'c1' }), todo({ id: 'y', title: 'Y' }), todo({ id: 'z', title: 'Z', category_id: 'c1' })] });
    renderComponent({ component: 'TodoList', categoryId: 'c1', limit: 1 }, [], undefined, { provider });
    const list = screen.getByRole('list', { name: '할 일 목록' });
    expect(within(list).getAllByRole('checkbox')).toHaveLength(1);
    expect(within(list).getByText('외 1개')).toBeInTheDocument();
  });

  it('shows an empty state when nothing matches, and updates live', () => {
    const provider = createMemoryProvider({ todos: [] });
    renderComponent({ component: 'TodoList', filter: 'all' }, [], undefined, { provider });
    expect(screen.getByText('해당하는 할 일이 없어요')).toBeInTheDocument();
    act(() => provider.set({ todos: [todo({ title: '새 할 일' })] }));
    expect(screen.getByText('새 할 일')).toBeInTheDocument();
  });

  it('needs listTodos on the provider', () => {
    const { listTodos: _omit, ...partial } = createMemoryProvider({});
    renderComponent({ component: 'TodoList' }, [], undefined, { provider: partial });
    expect(screen.getByRole('note')).toBeInTheDocument();
  });
});

describe('TodoQuickAdd', () => {
  it('prefills, requires a title, and raises todo.create once with the edited values', async () => {
    const provider = createMemoryProvider({ categories: [{ ...base, id: 'c1', name: '업무', sort_order: 0 }] });
    const { onAction } = renderComponent({ component: 'TodoQuickAdd', title: '우유 사기', categoryId: 'c1' }, [], undefined, { provider });
    const title = screen.getByLabelText('할 일');
    expect(title).toHaveValue('우유 사기');
    await userEvent.clear(title);
    expect(screen.getByRole('button', { name: '추가' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.type(title, '빵 사기');
    await userEvent.click(screen.getByRole('button', { name: '추가' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0]![0].event).toEqual({ name: 'todo.create', context: { title: '빵 사기', categoryId: 'c1' } });
    expect(screen.getByText('할 일 추가를 요청했어요')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '추가 요청함' })).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('Bookmarks', () => {
  it('BookmarkCard shows live data and marks read through a local action', async () => {
    const provider = createMemoryProvider({ bookmarks: [bookmark()], bookmarkCategories: [{ ...base, id: 'k', name: '읽을거리' }] });
    provider.set({ bookmarks: [bookmark({ category_id: 'k' })], bookmarkCategories: [{ ...base, id: 'k', name: '읽을거리' }] });
    const { onAction } = renderComponent({ component: 'BookmarkCard', bookmarkId: 'b1' }, [], undefined, { provider });
    expect(screen.getByRole('link', { name: '좋은 글' })).toHaveAttribute('href', 'https://example.com/post');
    expect(screen.getByText('읽을거리')).toBeInTheDocument();
    expect(screen.getByText('안 읽음')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '읽음으로 표시' }));
    expect(onAction.mock.calls[0]![0].event).toEqual({ name: 'bookmark.markRead', context: { bookmarkId: 'b1' } });
    act(() => provider.set({ bookmarks: [bookmark({ is_read: true })] }));
    expect(screen.queryByText('안 읽음')).toBeNull();
  });

  it('only loads https thumbnails', () => {
    const provider = createMemoryProvider({ bookmarks: [bookmark({ thumbnail: 'http://insecure.test/a.png' })] });
    const { container } = renderComponent({ component: 'BookmarkCard', bookmarkId: 'b1' }, [], undefined, { provider });
    expect(container.querySelector('img')).toBeNull();
  });

  it('BookmarkList applies unreadOnly and limit', () => {
    const provider = createMemoryProvider({ bookmarks: [bookmark({ id: '1', title: '안읽음1' }), bookmark({ id: '2', title: '읽음', is_read: true }), bookmark({ id: '3', title: '안읽음2' })] });
    renderComponent({ component: 'BookmarkList', unreadOnly: true, limit: 5 }, [], undefined, { provider });
    expect(screen.getByText('안읽음1')).toBeInTheDocument();
    expect(screen.getByText('안읽음2')).toBeInTheDocument();
    expect(screen.queryByText('읽음')).toBeNull();
  });

  it('LinkPreview shows the host and links out', () => {
    renderComponent({ component: 'LinkPreview', url: 'https://news.example.com/a/b' });
    expect(screen.getByRole('link', { name: 'news.example.com' })).toBeInTheDocument();
  });
});

describe('Events and calendar', () => {
  it('EventCard shows title, place and reminders from the provider, and edits through event.update', async () => {
    const reminders: Reminder[] = [{ id: 'r1', user_id: U, target_type: 'event', target_id: 'e1', offset_min: 120, is_default: true, created_at: base.created_at }];
    const provider = createMemoryProvider({ events: [event()], reminders });
    const { onAction } = renderComponent({ component: 'EventCard', eventId: 'e1' }, [], undefined, { provider });
    expect(screen.getByText('팀 회의')).toBeInTheDocument();
    expect(screen.getByText(/3층 회의실/)).toBeInTheDocument();
    expect(screen.getByText(/2시간 전/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '수정' }));
    expect(onAction.mock.calls[0]![0].event).toEqual({ name: 'event.update', context: { eventId: 'e1' } });
  });

  it('EventCard says all-day events are all-day', () => {
    const provider = createMemoryProvider({ events: [event({ all_day: true })] });
    renderComponent({ component: 'EventCard', eventId: 'e1' }, [], undefined, { provider });
    expect(screen.getByText(/종일/)).toBeInTheDocument();
  });

  it('AgendaView groups events by day and notes empty days', () => {
    const day = new Date(2026, 11, 5);
    const provider = createMemoryProvider({
      events: [event({ id: 'x', title: '오늘 일정', start_at: new Date(2026, 11, 5, 10).toISOString(), end_at: new Date(2026, 11, 5, 11).toISOString() })],
    });
    renderComponent({ component: 'AgendaView', date: '2026-12-05', days: 2 }, [], undefined, { provider });
    expect(day.getDate()).toBe(5);
    const days = screen.getAllByRole('listitem');
    expect(days).toHaveLength(2);
    expect(within(days[0]!).getByText('오늘 일정')).toBeInTheDocument();
    expect(within(days[1]!).getByText('일정이 없어요')).toBeInTheDocument();
  });

  it('MiniCalendar lays out the month and marks highlighted days accessibly', () => {
    renderComponent({ component: 'MiniCalendar', month: '2026-12', highlights: ['2026-12-05', '2026-12-25'] });
    expect(screen.getByRole('table', { name: '2026년 12월' })).toBeInTheDocument();
    expect(screen.getAllByText('(일정 있음)', { exact: false })).toHaveLength(2);
    expect(screen.getByText('31')).toBeInTheDocument();
    expect(screen.queryByText('32')).toBeNull();
  });

  it('FreeSlotPicker selects a slot into the data model and then creates an event', async () => {
    const slots = [
      { start: '2026-12-05T01:00:00Z', end: '2026-12-05T02:00:00Z' },
      { start: '2026-12-05T05:00:00Z', end: '2026-12-05T06:00:00Z' },
    ];
    const { store, onAction } = renderComponent({ component: 'FreeSlotPicker', slots, bind: '/slot' });
    const create = screen.getByRole('button', { name: '이 시간으로 일정 만들기' });
    expect(create).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getAllByRole('radio')[1]!);
    expect(store.getSurface('s1')!.dataModel).toEqual({ slot: slots[1] });
    await userEvent.click(create);
    expect(onAction.mock.calls[0]![0].event).toEqual({ name: 'event.create', context: slots[1] });
  });

  it('ConflictNotice lists the conflicting events', () => {
    const provider = createMemoryProvider({ events: [event({ id: 'e1', title: '회의 A' }), event({ id: 'e2', title: '회의 B' })] });
    renderComponent({ component: 'ConflictNotice', eventIds: ['e1', 'e2'] }, [], undefined, { provider });
    expect(screen.getByText('일정이 겹쳐요')).toBeInTheDocument();
    expect(screen.getByText(/회의 A/)).toBeInTheDocument();
    expect(screen.getByText(/회의 B/)).toBeInTheDocument();
  });
});

describe('ReminderEditor', () => {
  const rem = (id: string, offset: number): Reminder => ({ id, user_id: U, target_type: 'todo', target_id: 't1', offset_min: offset, is_default: false, created_at: base.created_at });

  it('lists reminders and supports add and remove through the provider', async () => {
    const addReminder = vi.fn();
    const removeReminder = vi.fn();
    const provider = { ...createMemoryProvider({ reminders: [rem('r1', 120)] }), addReminder, removeReminder };
    renderComponent({ component: 'ReminderEditor', targetType: 'todo', targetId: 't1' }, [], undefined, { provider });
    expect(screen.getByText('2시간 전')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '2시간 전 알림 삭제' }));
    expect(removeReminder).toHaveBeenCalledWith('r1');
    const amount = screen.getByLabelText('간격');
    await userEvent.clear(amount);
    await userEvent.type(amount, '30');
    await userEvent.selectOptions(screen.getByLabelText('단위'), '분 전');
    await userEvent.click(screen.getByRole('button', { name: '알림 추가' }));
    expect(addReminder).toHaveBeenCalledWith('todo', 't1', 30);
  });

  it('rejects duplicates and invalid input, and stops at 5', async () => {
    const addReminder = vi.fn();
    const provider = { ...createMemoryProvider({ reminders: [rem('r1', 120)] }), addReminder, removeReminder: vi.fn() };
    renderComponent({ component: 'ReminderEditor', targetType: 'todo', targetId: 't1' }, [], undefined, { provider });
    await userEvent.click(screen.getByRole('button', { name: '알림 추가' })); // default 2 hours = duplicate
    expect(screen.getByText('이미 있는 알림이에요')).toBeInTheDocument();
    const amount = screen.getByLabelText('간격');
    await userEvent.clear(amount);
    await userEvent.type(amount, '1.5');
    await userEvent.click(screen.getByRole('button', { name: '알림 추가' }));
    expect(screen.getByText('올바른 시간을 입력해 주세요')).toBeInTheDocument();
    expect(addReminder).not.toHaveBeenCalled();
  });

  it('is read-only without mutation support, and full at 5', () => {
    const five = [1, 2, 3, 4, 5].map((n) => rem(`r${n}`, n * 10));
    const provider = createMemoryProvider({ reminders: five });
    renderComponent({ component: 'ReminderEditor', targetType: 'todo', targetId: 't1' }, [], undefined, { provider });
    expect(screen.getByText('알림 (5/5)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '알림 추가' })).toBeNull();
  });
});

describe('FileCard, EngineStatus, MemoryCard, HandoffCard, ToolCallSummary, DiffView', () => {
  it('FileCard shows per-device receipt and expiry', () => {
    const transfer: FileTransfer = {
      ...base,
      id: 'f1',
      r2_key: 'k',
      file_name: '보고서.pdf',
      mime_type: 'application/pdf',
      size: 1_500_000,
      uploader_device_id: null,
      target_device_ids: ['d1', 'd2'],
      acked_device_ids: ['d1'],
      expires_at: new Date(Date.now() + 3 * 3600_000 + 30_000).toISOString(),
    };
    const dev = (id: string, name: string) => ({ ...base, id, type: 'mobile' as const, name, is_core: false, push_token: null, last_seen_at: null, memory_enabled: false, memory_status: 'off', public_key: null, revoked_at: null, platform: null });
    const provider = createMemoryProvider({ files: [transfer], devices: [dev('d1', '내 폰'), dev('d2', '태블릿')] });
    renderComponent({ component: 'FileCard', transferId: 'f1' }, [], undefined, { provider });
    expect(screen.getByText('보고서.pdf')).toBeInTheDocument();
    expect(screen.getByText('1.4 MB')).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('받음');
    expect(items[0]).toHaveTextContent('내 폰');
    expect(items[1]).toHaveTextContent('대기 중');
    expect(screen.getByText('3시간 뒤 만료돼요')).toBeInTheDocument();
  });

  it('EngineStatus shows Core state and engine availability', () => {
    const provider = createMemoryProvider({
      engineStatus: { coreOnline: false, engines: [{ id: 'claude-code', available: true }, { id: 'ollama', available: false }] },
    });
    renderComponent({ component: 'EngineStatus' }, [], undefined, { provider });
    expect(screen.getAllByText('Core PC 오프라인').length).toBeGreaterThan(0);
    expect(screen.getByText('Claude Code')).toBeInTheDocument();
    expect(screen.getByText('Ollama (사용 불가)')).toBeInTheDocument();
  });

  it('MemoryCard edits via agent.send and forgets via memory.forget', async () => {
    const { onAction } = renderComponent({ component: 'MemoryCard', pagePath: 'people/kim.md', excerpt: '아침형' });
    expect(screen.getByText('이걸 기억했어요')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '수정' }));
    expect(onAction.mock.calls[0]![0].event).toEqual({ name: 'agent.send', context: { request: 'memory.edit', pagePath: 'people/kim.md' } });
    await userEvent.click(screen.getByRole('button', { name: '잊기' }));
    const [action, ev] = onAction.mock.calls[1]!;
    expect(action.event).toEqual({ name: 'memory.forget', context: { pagePath: 'people/kim.md' } });
    expect(ev.classification).toEqual({ target: 'agent', jobKind: 'memory_delete' });
    expect(screen.getByText('잊도록 요청했어요')).toBeInTheDocument();
  });

  it('HandoffCard names both engines and lists next steps', () => {
    renderComponent({ component: 'HandoffCard', fromEngine: 'codex', toEngine: 'ollama', summary: '요약 내용', nextSteps: ['하나', '둘'] });
    expect(screen.getByText('Codex')).toBeInTheDocument();
    expect(screen.getByText('Ollama')).toBeInTheDocument();
    expect(screen.getByText('요약 내용')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['하나', '둘']);
  });

  it('ToolCallSummary counts calls and failures', () => {
    renderComponent({
      component: 'ToolCallSummary',
      calls: [{ name: 'ls', status: 'done' }, { name: 'rm', status: 'error', detail: '권한 없음' }],
    });
    expect(screen.getByText(/2개 작업을 실행했어요 \(실패 1\)/)).toBeInTheDocument();
    expect(screen.getByText('권한 없음')).toBeInTheDocument();
  });

  it('DiffView marks additions and deletions for screen readers too', () => {
    const { container } = renderComponent({ component: 'DiffView', filename: 'a.ts', diff: '-old\n+new\n same' });
    expect(container.querySelector('.a2-diff-add')).toHaveTextContent('추가: +new');
    expect(container.querySelector('.a2-diff-del')).toHaveTextContent('삭제: -old');
  });
});

describe('DailyBriefing', () => {
  it('combines the day events, due todos and unread bookmarks', () => {
    const provider = createMemoryProvider({
      events: [event({ title: '아침 회의', start_at: new Date(2026, 11, 5, 9).toISOString(), end_at: new Date(2026, 11, 5, 10).toISOString() })],
      todos: [todo({ id: 'a', title: '오늘 마감', due_at: new Date(2026, 11, 5, 18).toISOString() }), todo({ id: 'b', title: '먼 미래', due_at: new Date(2027, 0, 1).toISOString() }), todo({ id: 'c', title: '끝남', done: true, due_at: new Date(2026, 11, 5, 8).toISOString() })],
      bookmarks: [bookmark({ title: '안 읽은 글' }), bookmark({ id: 'b2', title: '읽은 글', is_read: true })],
    });
    renderComponent({ component: 'DailyBriefing', date: '2026-12-05' }, [], undefined, { provider });
    expect(screen.getByText('아침 회의')).toBeInTheDocument();
    expect(screen.getByText('오늘 마감')).toBeInTheDocument();
    expect(screen.queryByText('먼 미래')).toBeNull();
    expect(screen.queryByText('끝남')).toBeNull();
    expect(screen.getByText('안 읽은 글')).toBeInTheDocument();
    expect(screen.queryByText('읽은 글')).toBeNull();
  });
});

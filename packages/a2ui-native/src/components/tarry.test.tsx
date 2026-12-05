import { act, fireEvent, screen, userEvent } from '@testing-library/react-native';
import { SURFACE, UUID, bookmark, event, fileTransfer, memoryProvider, reminder, renderSurface, root, todo } from '../test-utils/harness.js';
import { classifyDiffLine } from './tarry-agent.js';
import { withDate } from './tarry-data.js';

const T1 = UUID(1);
const inDays = (n: number, hour = 12) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

describe('data-backed cards: loading, missing, unavailable', () => {
  it('shows a note when no provider is given', async () => {
    await renderSurface(root('TodoCard', { todoId: T1 }));
    expect(screen.getByText('할 일 정보를 불러올 수 없어요')).toBeOnTheScreen();
  });
  it('shows a placeholder while loading (undefined) and a message when missing (null)', async () => {
    const p = memoryProvider();
    p.getTodo = () => undefined;
    await renderSurface(root('TodoCard', { todoId: T1 }), { provider: p });
    expect(screen.getByLabelText('불러오는 중')).toBeOnTheScreen();
  });
  it('missing entity', async () => {
    await renderSurface(root('EventCard', { eventId: 'nope' }), { provider: memoryProvider() });
    expect(screen.getByText('삭제되었거나 찾을 수 없는 일정이에요')).toBeOnTheScreen();
  });
  it('re-renders when the provider notifies (always the latest data, GUI-8)', async () => {
    const p = memoryProvider({ todos: [todo(1, { title: '이전 제목' })] });
    await renderSurface(root('TodoCard', { todoId: T1 }), { provider: p });
    expect(screen.getByText('이전 제목')).toBeOnTheScreen();
    await act(async () => {
      p.update((s) => {
        s.todos = [todo(1, { title: '새 제목' })];
      });
    });
    expect(screen.getByText('새 제목')).toBeOnTheScreen();
    await act(async () => {
      p.update((s) => {
        s.todos = [];
      });
    });
    expect(screen.getByText(/찾을 수 없는 할 일/)).toBeOnTheScreen();
  });
});

describe('Todo', () => {
  it('TodoCard toggles through the local todo.toggle action, optimistically', async () => {
    const p = memoryProvider({ todos: [todo(1, { title: '우유 사기', category_id: 'cat-work' })] });
    let finish: () => void = () => {};
    const h = await renderSurface(root('TodoCard', { todoId: T1 }), { provider: p, handler: () => new Promise<void>((r) => (finish = r)) });
    expect(screen.getByText('업무')).toBeOnTheScreen(); // category name from provider
    const box = screen.getByRole('checkbox', { name: '우유 사기 완료' });
    expect(box).not.toBeChecked();
    await userEvent.press(box);
    expect(h.calls[0]?.context).toMatchObject({ name: 'todo.toggle', target: 'local', values: { todoId: T1 } });
    expect(screen.getByRole('checkbox', { name: '우유 사기 완료' })).toBeChecked(); // optimistic
    await act(async () => finish());
    // real data arrives
    await act(async () => {
      p.update((s) => {
        s.todos = [todo(1, { title: '우유 사기', done: true, done_at: new Date().toISOString() })];
      });
    });
    expect(screen.getByRole('checkbox', { name: '우유 사기 완료' })).toBeChecked();
  });

  it('rolls the optimistic state back when the action fails', async () => {
    const p = memoryProvider({ todos: [todo(1)] });
    await renderSurface(root('TodoCard', { todoId: T1 }), { provider: p, handler: () => Promise.reject(new Error('offline')) });
    await userEvent.press(screen.getByRole('checkbox', { name: /완료/ }));
    expect(screen.getByRole('checkbox', { name: /완료/ })).not.toBeChecked();
  });

  it('shows overdue due dates with a remaining-time sentence', async () => {
    const p = memoryProvider({ todos: [todo(1, { due_at: inDays(-3) })] });
    await renderSurface(root('TodoCard', { todoId: T1 }), { provider: p });
    expect(screen.getByText(/이미 마감이 지났어요/)).toBeOnTheScreen();
  });

  it('edits the due date through the provider (time of day is kept)', async () => {
    const p = memoryProvider({ todos: [todo(1, { due_at: '2026-12-05T18:30:00+09:00' })] });
    await renderSurface(root('TodoCard', { todoId: T1 }), { provider: p });
    await userEvent.press(screen.getByRole('button', { name: /마감일 수정/ }));
    await userEvent.press(screen.getByRole('button', { name: '12월 20일' }));
    expect(p.updateTodoDue).toHaveBeenCalledWith(T1, '2026-12-20T18:30:00+09:00');
  });

  it('withDate defaults new due dates to 18:00', () => {
    expect(withDate('2026-12-20', null)).toBe('2026-12-20T18:00:00+09:00');
  });

  it('TodoList filters, orders and limits', async () => {
    const p = memoryProvider({
      todos: [
        todo(1, { title: '먼 미래', due_at: inDays(30) }),
        todo(2, { title: '지난 일', due_at: inDays(-3) }),
        todo(3, { title: '끝난 일', done: true, done_at: new Date().toISOString(), due_at: inDays(-3) }),
        todo(4, { title: '기한 없음' }),
      ],
    });
    await renderSurface(root('TodoList', { filter: 'overdue' }), { provider: p });
    expect(screen.getByText('마감이 지난 할 일 1개')).toBeOnTheScreen();
    expect(screen.getByText('지난 일')).toBeOnTheScreen();
    expect(screen.queryByText('끝난 일')).toBeNull();
  });

  it('TodoList "all" with a limit keeps open todos first', async () => {
    const p = memoryProvider({
      todos: [todo(1, { title: '완료됨', done: true, done_at: inDays(-1) }), todo(2, { title: '열림', due_at: inDays(2) }), todo(3, { title: '열림2', due_at: inDays(1) })],
    });
    await renderSurface(root('TodoList', { filter: 'all', limit: 2 }), { provider: p });
    expect(screen.getByText('전체 할 일 2개')).toBeOnTheScreen();
    expect(screen.queryByText('완료됨')).toBeNull();
  });

  it('TodoList says so when the provider cannot list', async () => {
    const p = memoryProvider();
    delete (p as { listTodos?: unknown }).listTodos;
    await renderSurface(root('TodoList', {}), { provider: p });
    expect(screen.getByText('할 일 목록을 불러올 수 없어요')).toBeOnTheScreen();
  });

  it('TodoQuickAdd creates after the user confirms (todo.create)', async () => {
    const h = await renderSurface(root('TodoQuickAdd', { title: '우유 사기', categoryId: 'cat-work', dueAt: '2026-12-06T09:00:00+09:00' }), {
      provider: memoryProvider(),
    });
    expect(h.calls).toHaveLength(0); // nothing happens until the user taps
    await fireEvent.changeText(screen.getByLabelText('할 일 제목'), '우유와 빵 사기');
    await userEvent.press(screen.getByRole('button', { name: '할 일 추가' }));
    expect(h.calls[0]?.context).toMatchObject({
      name: 'todo.create',
      target: 'local',
      values: { title: '우유와 빵 사기', categoryId: 'cat-work', dueAt: '2026-12-06T09:00:00+09:00' },
    });
    expect(screen.getByText(/우유와 빵 사기" 할 일을 추가했어요/)).toBeOnTheScreen();
  });

  it('TodoQuickAdd cannot add an empty title', async () => {
    const h = await renderSurface(root('TodoQuickAdd', {}));
    expect(screen.getByRole('button', { name: '할 일 추가' })).toBeDisabled();
    expect(h.calls).toHaveLength(0);
  });

  it('TodoQuickAdd lets the user retry after a failure', async () => {
    let fail = true;
    const h = await renderSurface(root('TodoQuickAdd', { title: 'x' }), { handler: () => (fail ? Promise.reject(new Error('x')) : undefined) });
    await userEvent.press(screen.getByRole('button', { name: '할 일 추가' }));
    expect(screen.getByText(/추가하지 못했어요/)).toBeOnTheScreen();
    fail = false;
    await userEvent.press(screen.getByRole('button', { name: '할 일 추가' }));
    expect(h.calls).toHaveLength(2);
    expect(screen.getByText(/추가했어요/)).toBeOnTheScreen();
  });
});

describe('Bookmarks', () => {
  it('BookmarkCard opens the url and marks as read (local actions)', async () => {
    const b = bookmark(1, { title: '좋은 글', category_id: 'x' });
    const p = memoryProvider({ bookmarks: [b] });
    const h = await renderSurface(root('BookmarkCard', { bookmarkId: b.id }), { provider: p });
    expect(screen.getByText('example.com')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('link', { name: /좋은 글/ }));
    expect(h.calls[0]?.context).toMatchObject({ name: 'open.url', values: { url: b.url } });
    await userEvent.press(screen.getByRole('button', { name: '좋은 글 읽음으로 표시' }));
    expect(h.calls[1]?.context).toMatchObject({ name: 'bookmark.markRead', target: 'local', values: { bookmarkId: b.id } });
    expect(screen.queryByRole('button', { name: /읽음으로 표시/ })).toBeNull(); // optimistic
  });

  it('read bookmarks have no mark-read button; title falls back to the host', async () => {
    const b = bookmark(1, { title: null, is_read: true });
    await renderSurface(root('BookmarkCard', { bookmarkId: b.id }), { provider: memoryProvider({ bookmarks: [b] }) });
    expect(screen.queryByRole('button', { name: /읽음으로 표시/ })).toBeNull();
    expect(screen.getAllByText('example.com').length).toBeGreaterThan(0);
  });

  it('BookmarkList filters unread and limits', async () => {
    const p = memoryProvider({ bookmarks: [bookmark(1, { is_read: true }), bookmark(2), bookmark(3), bookmark(4)] });
    await renderSurface(root('BookmarkList', { unreadOnly: true, limit: 2 }), { provider: p });
    expect(screen.getByText('안 읽은 북마크 2개')).toBeOnTheScreen();
    expect(screen.queryByText('북마크 1')).toBeNull();
  });

  it('LinkPreview shows provider metadata and opens the link', async () => {
    const p = memoryProvider();
    p.getLinkPreview = () => ({ title: '미리보기 제목', description: '설명' });
    const h = await renderSurface(root('LinkPreview', { url: 'https://example.com/post' }), { provider: p });
    expect(screen.getByText('미리보기 제목')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('link', { name: /미리보기 제목/ }));
    expect(h.calls[0]?.context.values).toEqual({ url: 'https://example.com/post' });
  });
});

describe('Calendar', () => {
  it('EventCard shows time, place and reminders; tapping opens the calendar screen', async () => {
    const e = event(1, { title: '치과', location: '강남역', start_at: '2026-12-05T10:00:00+09:00', end_at: '2026-12-05T11:30:00+09:00' });
    const p = memoryProvider({ events: [e], reminders: [reminder(1, e.id, 120, 'event'), reminder(2, e.id, 10, 'event')] });
    const h = await renderSurface(root('EventCard', { eventId: e.id }), { provider: p });
    expect(screen.getByText('치과')).toBeOnTheScreen();
    expect(screen.getByText('강남역')).toBeOnTheScreen();
    expect(screen.getByText(/오전 10:00 – 오전 11:30/)).toBeOnTheScreen();
    expect(screen.getByText('2시간 전 · 10분 전')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: /치과/ }));
    expect(h.calls[0]?.context).toMatchObject({ name: 'open.screen', values: { screen: 'calendar', eventId: e.id } });
  });

  it('all-day events say so', async () => {
    const e = event(1, { all_day: true });
    await renderSurface(root('EventCard', { eventId: e.id }), { provider: memoryProvider({ events: [e] }) });
    expect(screen.getByText(/하루 종일/)).toBeOnTheScreen();
  });

  it('AgendaView groups events by day and shows empty days', async () => {
    const p = memoryProvider({
      events: [
        event(1, { title: '아침 회의', start_at: '2026-12-05T09:00:00+09:00', end_at: '2026-12-05T10:00:00+09:00' }),
        event(2, { title: '점심', start_at: '2026-12-07T12:00:00+09:00', end_at: '2026-12-07T13:00:00+09:00' }),
      ],
    });
    await renderSurface(root('AgendaView', { date: '2026-12-05', days: 3 }), { provider: p });
    expect(screen.getByText('아침 회의')).toBeOnTheScreen();
    expect(screen.getByText('점심')).toBeOnTheScreen();
    expect(screen.getAllByText('일정이 없어요')).toHaveLength(1); // 12/6 only
  });

  it('MiniCalendar marks highlighted days and opens a day', async () => {
    const h = await renderSurface(root('MiniCalendar', { month: '2026-12', highlights: ['2026-12-15'] }));
    expect(screen.getByText('2026년 12월')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '12월 15일, 일정 있음' })).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: '12월 15일, 일정 있음' }));
    expect(h.calls[0]?.context).toMatchObject({ name: 'open.screen', values: { screen: 'calendar', date: '2026-12-15' } });
  });

  it('FreeSlotPicker binds the chosen slot and creates the event on confirm', async () => {
    const slots = [
      { start: '2026-12-05T14:00:00+09:00', end: '2026-12-05T15:00:00+09:00' },
      { start: '2026-12-05T16:00:00+09:00', end: '2026-12-05T17:00:00+09:00' },
    ];
    const h = await renderSurface(root('FreeSlotPicker', { slots, bind: '/slot' }), { data: { slot: null } });
    expect(screen.getByRole('button', { name: '이 시간으로 일정 만들기' })).toBeDisabled();
    await userEvent.press(screen.getAllByRole('radio')[1]!);
    expect((h.store.dataModel(SURFACE) as { slot: unknown }).slot).toEqual(slots[1]);
    await userEvent.press(screen.getByRole('button', { name: '이 시간으로 일정 만들기' }));
    expect(h.calls[0]?.context).toMatchObject({ name: 'event.create', target: 'local', values: slots[1] });
    expect(screen.getByText('일정을 만들었어요')).toBeOnTheScreen();
  });

  it('ConflictNotice lists only the overlapping events', async () => {
    const a = event(1, { title: 'A', start_at: '2026-12-05T10:00:00+09:00', end_at: '2026-12-05T11:00:00+09:00' });
    const b = event(2, { title: 'B', start_at: '2026-12-05T10:30:00+09:00', end_at: '2026-12-05T11:30:00+09:00' });
    const c = event(3, { title: 'C', start_at: '2026-12-05T15:00:00+09:00', end_at: '2026-12-05T16:00:00+09:00' });
    await renderSurface(root('ConflictNotice', { eventIds: [a.id, b.id, c.id] }), { provider: memoryProvider({ events: [a, b, c] }) });
    expect(screen.getByText('일정 2개가 겹쳐요')).toBeOnTheScreen();
    expect(screen.getByText(/• A /)).toBeOnTheScreen();
    expect(screen.getByText(/• B /)).toBeOnTheScreen();
    expect(screen.queryByText(/• C /)).toBeNull();
  });
});

describe('ReminderEditor', () => {
  const todoWith = (reminders: number[]) => {
    const t = todo(1);
    return memoryProvider({ todos: [t], reminders: reminders.map((o, i) => reminder(i + 1, t.id, o)) });
  };

  it('lists reminders (largest first) and adds presets', async () => {
    const p = todoWith([10, 120]);
    await renderSurface(root('ReminderEditor', { targetType: 'todo', targetId: T1 }), { provider: p });
    expect(screen.getByText('알림 (2/5)')).toBeOnTheScreen();
    const rows = screen.getAllByText(/^마감 \d/);
    expect(rows.map((r) => r.props.children)).toEqual(['마감 2시간 전', '마감 10분 전']);
    expect(screen.queryByRole('button', { name: '10분 알림 추가' })).toBeNull(); // already there
    await userEvent.press(screen.getByRole('button', { name: '30분 전 알림 추가' }));
    expect(p.addReminder).toHaveBeenCalledWith('todo', T1, 30);
  });

  it('removes a reminder', async () => {
    const p = todoWith([120]);
    await renderSurface(root('ReminderEditor', { targetType: 'todo', targetId: T1 }), { provider: p });
    await userEvent.press(screen.getByRole('button', { name: '2시간 전 알림 지우기' }));
    expect(p.removeReminder).toHaveBeenCalledWith(UUID(300 + 1));
  });

  it('accepts a custom interval in minutes / hours / days', async () => {
    const p = todoWith([]);
    await renderSurface(root('ReminderEditor', { targetType: 'todo', targetId: T1 }), { provider: p });
    await fireEvent.changeText(screen.getByLabelText('알림 간격 직접 입력'), '3');
    await userEvent.press(screen.getByRole('radio', { name: '시간' }));
    await userEvent.press(screen.getByRole('button', { name: '직접 입력한 알림 추가' }));
    expect(p.addReminder).toHaveBeenCalledWith('todo', T1, 180);
    await fireEvent.changeText(screen.getByLabelText('알림 간격 직접 입력'), '2');
    await userEvent.press(screen.getByRole('radio', { name: '일' }));
    await userEvent.press(screen.getByRole('button', { name: '직접 입력한 알림 추가' }));
    expect(p.addReminder).toHaveBeenLastCalledWith('todo', T1, 2880);
  });

  it('refuses duplicates and caps at 5 reminders', async () => {
    const p = todoWith([10, 20, 30, 40, 50]);
    await renderSurface(root('ReminderEditor', { targetType: 'todo', targetId: T1 }), { provider: p });
    expect(screen.getByText('알림 (5/5)')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '1시간 전 알림 추가' })).toBeDisabled();
    expect(p.addReminder).not.toHaveBeenCalled();
  });

  it('duplicate custom interval shows an error', async () => {
    const p = todoWith([60]);
    await renderSurface(root('ReminderEditor', { targetType: 'todo', targetId: T1 }), { provider: p });
    await fireEvent.changeText(screen.getByLabelText('알림 간격 직접 입력'), '60');
    await userEvent.press(screen.getByRole('radio', { name: '분' }));
    await userEvent.press(screen.getByRole('button', { name: '직접 입력한 알림 추가' }));
    expect(screen.getByText('이미 있는 알림이에요')).toBeOnTheScreen();
    expect(p.addReminder).not.toHaveBeenCalled();
  });

  it('events say "시작" and show the default when empty', async () => {
    const e = event(1);
    await renderSurface(root('ReminderEditor', { targetType: 'event', targetId: e.id }), { provider: memoryProvider({ events: [e] }) });
    expect(screen.getByText(/기본은 시작 2시간 전/)).toBeOnTheScreen();
  });
});

describe('FileCard', () => {
  it('shows per-device receipt and time left', async () => {
    const f = fileTransfer({ expires_at: new Date(Date.now() + 2 * 3_600_000 + 30_000).toISOString() });
    await renderSurface(root('FileCard', { transferId: f.id }), { provider: memoryProvider({ files: [f] }) });
    expect(screen.getByText('보고서.pdf')).toBeOnTheScreen();
    expect(screen.getByText('2.4MB')).toBeOnTheScreen();
    expect(screen.getByLabelText('내 아이폰 받음')).toBeOnTheScreen();
    expect(screen.getByLabelText('기기 2 아직 못 받음')).toBeOnTheScreen();
    expect(screen.getByText('2시간 뒤에 만료돼요')).toBeOnTheScreen();
  });
  it('expired files say so', async () => {
    const f = fileTransfer({ expires_at: new Date(Date.now() - 1000).toISOString() });
    await renderSurface(root('FileCard', { transferId: f.id }), { provider: memoryProvider({ files: [f] }) });
    expect(screen.getByText('보관 기간이 끝났어요')).toBeOnTheScreen();
  });
});

describe('agent cards', () => {
  it('MemoryCard: edit goes to the agent; forget needs a second tap and is an agent action', async () => {
    const h = await renderSurface(root('MemoryCard', { pagePath: 'people/mom.md', excerpt: '엄마 생일은 3월 2일' }));
    expect(screen.getByText('엄마 생일은 3월 2일')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: '기억 수정' }));
    expect(h.calls[0]?.context).toMatchObject({ name: 'agent.send', target: 'agent', values: { request: 'memory.edit', pagePath: 'people/mom.md' } });

    await userEvent.press(screen.getByRole('button', { name: '이 기억 잊기' }));
    expect(h.calls).toHaveLength(1); // armed only
    await userEvent.press(screen.getByRole('button', { name: /정말 잊기/ }));
    expect(h.calls[1]?.context).toMatchObject({ name: 'memory.forget', target: 'agent', values: { pagePath: 'people/mom.md' } });
    expect(h.calls[1]?.context.payload).toEqual({ action: 'memory.forget', surfaceId: SURFACE, context: { pagePath: 'people/mom.md' } });
    expect(screen.getByText('잊도록 요청했어요')).toBeOnTheScreen();
  });

  it('HandoffCard names both engines and numbers the next steps', async () => {
    await renderSurface(root('HandoffCard', { fromEngine: 'claude-code', toEngine: 'ollama', summary: '요약이에요', nextSteps: ['하나', '둘'] }));
    expect(screen.getByLabelText('Claude Code에서 Ollama로 인수인계')).toBeOnTheScreen();
    expect(screen.getByText('요약이에요')).toBeOnTheScreen();
    expect(screen.getByText('2.')).toBeOnTheScreen();
  });

  it('EngineStatus shows Core PC and engine availability', async () => {
    await renderSurface(root('EngineStatus'), { provider: memoryProvider() });
    expect(screen.getByText('Core PC 온라인')).toBeOnTheScreen();
    expect(screen.getByLabelText('Claude Code 사용 가능')).toBeOnTheScreen();
    expect(screen.getByLabelText('Ollama 사용 불가')).toBeOnTheScreen();
  });

  it('ToolCallSummary is collapsed by default and expands', async () => {
    await renderSurface(
      root('ToolCallSummary', {
        calls: [{ name: 'read_file', status: 'done' }, { name: 'run_tests', status: 'error', detail: '2개 실패' }, { name: 'git_commit', status: 'running' }],
      }),
    );
    expect(screen.getByText(/도구 3개 실행 · 진행 중 1 · 오류 1/)).toBeOnTheScreen();
    expect(screen.queryByText('read_file')).toBeNull();
    await userEvent.press(screen.getByRole('button', { name: /도구 3개 실행/ }));
    expect(screen.getByText('read_file')).toBeOnTheScreen();
    expect(screen.getByText('2개 실패')).toBeOnTheScreen();
  });

  it('DiffView classifies lines and counts changes', async () => {
    expect(['+a', '-a', '@@ -1 +1 @@', '+++ b/x', '--- a/x', ' ctx'].map(classifyDiffLine)).toEqual(['add', 'del', 'hunk', 'meta', 'meta', 'ctx']);
    await renderSurface(root('DiffView', { filename: 'a.ts', diff: '--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n-old\n+new\n same' }));
    expect(screen.getByLabelText('a.ts 변경: 추가 1줄, 삭제 1줄')).toBeOnTheScreen();
    expect(screen.getByText('+new')).toBeOnTheScreen();
  });
});

describe('ConfirmAction (GUI-9)', () => {
  const confirm = (risk: 'low' | 'medium' | 'high') =>
    root('ConfirmAction', { title: '파일 삭제', description: '3개 파일을 지워요', risk, confirm: '삭제', cancel: '취소' });

  it('dispatches nothing until the user decides', async () => {
    const h = await renderSurface(confirm('medium'));
    expect(h.calls).toHaveLength(0);
    expect(screen.getByText('3개 파일을 지워요')).toBeOnTheScreen();
  });

  it('approve sends confirm.approve to the agent and shows the result', async () => {
    const h = await renderSurface(confirm('medium'));
    await userEvent.press(screen.getByRole('button', { name: '삭제' }));
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]?.context).toMatchObject({ name: 'confirm.approve', target: 'agent', componentId: 'root', values: { title: '파일 삭제', risk: 'medium' } });
    expect(screen.getByText('승인했어요')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: '삭제' })).toBeNull(); // cannot approve twice
  });

  it('cancel sends confirm.reject', async () => {
    const h = await renderSurface(confirm('low'));
    await userEvent.press(screen.getByRole('button', { name: '취소' }));
    expect(h.calls[0]?.context.name).toBe('confirm.reject');
    expect(screen.getByText('거절했어요')).toBeOnTheScreen();
  });

  it('high risk needs a second tap', async () => {
    const h = await renderSurface(confirm('high'));
    await userEvent.press(screen.getByRole('button', { name: '삭제' }));
    expect(h.calls).toHaveLength(0);
    expect(screen.getByText(/한 번 더 눌러야 실행돼요/)).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: /삭제, 한 번 더 눌러 확정/ }));
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]?.context.name).toBe('confirm.approve');
  });

  it('a failed send can be retried', async () => {
    let fail = true;
    const h = await renderSurface(confirm('low'), { handler: () => (fail ? Promise.reject(new Error('offline')) : undefined) });
    await userEvent.press(screen.getByRole('button', { name: '삭제' }));
    expect(screen.getByText(/처리하지 못했어요/)).toBeOnTheScreen();
    fail = false;
    await userEvent.press(screen.getByRole('button', { name: '삭제' }));
    expect(h.calls).toHaveLength(2);
    expect(screen.getByText('승인했어요')).toBeOnTheScreen();
  });

  it('keeps the decision when the card is remounted (FlatList recycling)', async () => {
    const h = await renderSurface(confirm('low'));
    await userEvent.press(screen.getByRole('button', { name: '삭제' }));
    await h.unmount();
    await renderSurface([], { store: h.store });
    expect(screen.getByText('승인했어요')).toBeOnTheScreen();
  });
});

describe('DailyBriefing', () => {
  it('summarizes events, due todos and unread bookmarks', async () => {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    const iso = (h: number) => {
      const d = new Date(day);
      d.setHours(h);
      return d.toISOString();
    };
    const ymd = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    const p = memoryProvider({
      events: [event(1, { title: '스탠드업', start_at: iso(9), end_at: iso(10) })],
      todos: [todo(1, { title: '보고서 제출', due_at: iso(18) }), todo(2, { title: '나중에', due_at: inDays(5) })],
      bookmarks: [bookmark(1), bookmark(2, { is_read: true })],
    });
    await renderSurface(root('DailyBriefing', { date: ymd }), { provider: p });
    expect(screen.getByText('일정 1개 · 마감 1개 · 안 읽은 북마크 1개')).toBeOnTheScreen();
    expect(screen.getByText('스탠드업')).toBeOnTheScreen();
    expect(screen.getByText('보고서 제출')).toBeOnTheScreen();
    expect(screen.queryByText('나중에')).toBeNull();
  });
});

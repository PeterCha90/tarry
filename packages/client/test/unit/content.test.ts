import { describe, expect, it } from 'vitest';
import type { Bookmark, Todo } from '@tarry/shared';
import { createBookmarksApi, selectBookmarks } from '../../src/bookmarks.js';
import { createCalendarApi } from '../../src/calendar.js';
import { confirmationText, createRemindersApi, normalizeOffsets } from '../../src/reminders.js';
import { TODO_MEMO_MAX, createTodosApi, reorderSlots, selectTodos, validateCategoryName } from '../../src/todos.js';
import { fakeSupabase, makeCtx, op, type Call } from '../helpers/fake-supabase.js';

const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const inMs = (ms: number) => new Date(NOW + ms).toISOString();
const todo = (id: string, over: Partial<Todo> = {}): Todo => ({
  id,
  user_id: 'user-1',
  category_id: null,
  title: id,
  due_at: null,
  done: false,
  done_at: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...over,
});

describe('selectTodos (TODO-3, TODO-7)', () => {
  const list = [
    todo('none-old', { created_at: '2026-12-01T00:00:00Z' }),
    todo('due-late', { due_at: '2026-12-09T00:00:00Z', category_id: 'c1' }),
    todo('due-soon', { due_at: '2026-12-06T00:00:00Z', category_id: 'c1' }),
    todo('done', { done: true, due_at: '2026-12-07T00:00:00Z', category_id: 'c2' }),
    todo('none-new', { created_at: '2026-12-04T00:00:00Z' }),
  ];
  it('"전체" shows everything; category tabs filter; uncategorized works', () => {
    expect(selectTodos(list).length).toBe(5);
    expect(selectTodos(list, { category: 'all' }).length).toBe(5);
    expect(selectTodos(list, { category: 'c1' }).map((t) => t.id).sort()).toEqual(['due-late', 'due-soon']);
    expect(selectTodos(list, { category: 'uncategorized' }).map((t) => t.id).sort()).toEqual(['none-new', 'none-old']);
  });
  it('hideDone', () => {
    expect(selectTodos(list, { hideDone: true }).some((t) => t.done)).toBe(false);
  });
  it('sorts by due (nulls last, ties newest first) or by creation (newest first)', () => {
    expect(selectTodos(list, { sort: 'due' }).map((t) => t.id)).toEqual(['due-soon', 'done', 'due-late', 'none-new', 'none-old']);
    expect(selectTodos(list, { sort: 'created' })[0]?.id).toBe('none-new');
  });
  it('does not mutate its input', () => {
    const copy = [...list];
    selectTodos(list, { sort: 'due' });
    expect(list).toEqual(copy);
  });
});

describe('todos api', () => {
  const echo = (call: Call) => {
    const row = (op(call, 'insert')?.[0] ?? op(call, 'update')?.[0]) as Record<string, unknown> | undefined;
    if (call.name === 'reminder_defaults') return { data: { user_id: 'user-1', offsets_min: [120] } };
    if (call.name === 'reminders') return { data: (op(call, 'upsert')?.[0] as unknown[] | undefined) ?? [] };
    return row ? { data: { id: 'todo-1', ...row } } : undefined;
  };

  it('creates a todo and its default reminder when the due date is far enough away', async () => {
    const fake = fakeSupabase(echo);
    const ctx = makeCtx(fake, { now: () => NOW });
    const api = createTodosApi(ctx, createRemindersApi(ctx));
    const res = await api.create({ title: ' 보고서 ', dueAt: inMs(5 * 3_600_000) });
    expect(res.todo.title).toBe('보고서');
    expect(res.reminders?.plan.schedule.map((s) => s.offset_min)).toEqual([120]);
    expect(res.reminders?.confirmation).toBeNull();
    const ins = fake.calls.find((c) => c.name === 'reminders' && op(c, 'upsert'));
    expect(op(ins as Call, 'upsert')?.[1]).toEqual({ onConflict: 'target_type,target_id,offset_min', ignoreDuplicates: true });
    expect(op(ins as Call, 'upsert')?.[0]).toEqual([{ user_id: 'user-1', target_type: 'todo', target_id: res.todo.id, offset_min: 120, is_default: true }]);
  });

  it('memo: trimmed on create and update, blank clears it, and a to-do without one never names the column', async () => {
    const fake = fakeSupabase(echo);
    const ctx = makeCtx(fake, { now: () => NOW });
    const api = createTodosApi(ctx, createRemindersApi(ctx));
    const withMemo = await api.create({ title: '장보기', memo: '  우유\n계란  ' });
    expect(withMemo.todo.memo).toBe('우유\n계란');
    await api.create({ title: '메모 없음', memo: '   ' });
    const inserts = fake.calls.filter((c) => c.name === 'todos' && op(c, 'insert')).map((c) => op(c, 'insert')?.[0] as Record<string, unknown>);
    expect('memo' in inserts[1]!).toBe(false);
    expect((await api.update('todo-1', { memo: '  고침 ' })).memo).toBe('고침');
    expect((await api.update('todo-1', { memo: '  ' })).memo).toBeNull();
    expect((await api.update('todo-1', { memo: 'x'.repeat(TODO_MEMO_MAX + 50) })).memo).toHaveLength(TODO_MEMO_MAX);
    // a title-only update leaves the memo alone
    await api.update('todo-1', { title: '제목만' });
    const lastUpdate = fake.calls.filter((c) => c.name === 'todos' && op(c, 'update')).at(-1) as Call;
    expect('memo' in (op(lastUpdate, 'update')?.[0] as Record<string, unknown>)).toBe(false);
  });

  it('NOTI-9: a due date within 2 h skips the default reminder and returns the remaining time', async () => {
    const fake = fakeSupabase(echo);
    const ctx = makeCtx(fake, { now: () => NOW });
    const api = createTodosApi(ctx, createRemindersApi(ctx));
    const res = await api.create({ title: '급함', dueAt: inMs(3_600_000) });
    expect(res.reminders?.created).toEqual([]);
    expect(res.reminders?.confirmation).toBe('1시간 뒤 마감이에요 · 이미 지난 알림 1개는 건너뛰었어요');
    expect(fake.calls.some((c) => c.name === 'reminders' && op(c, 'upsert'))).toBe(false);
  });

  it('does not duplicate default reminders the server already attached', async () => {
    const fake = fakeSupabase((call) => {
      if (call.name === 'reminders') return { data: [{ id: 'r1', offset_min: 120, is_default: true }] };
      if (call.name === 'reminder_defaults') return { data: { offsets_min: [120] } };
      const row = op(call, 'insert')?.[0] as Record<string, unknown> | undefined;
      return row ? { data: row } : undefined;
    });
    const ctx = makeCtx(fake, { now: () => NOW });
    const res = await createTodosApi(ctx, createRemindersApi(ctx)).create({ title: 'x', dueAt: inMs(5 * 3_600_000) });
    expect(res.reminders?.created).toEqual([]);
    expect(res.reminders?.all).toHaveLength(1);
    expect(fake.calls.some((c) => c.name === 'reminders' && op(c, 'upsert'))).toBe(false);
  });

  it('NOTI-9: other reminders still go out when only some are past', async () => {
    const fake = fakeSupabase(echo);
    const ctx = makeCtx(fake, { now: () => NOW });
    const api = createTodosApi(ctx, createRemindersApi(ctx));
    const res = await api.create({ title: 'x', dueAt: inMs(3_600_000 * 3), reminders: [1440, 120, 10] });
    expect(res.reminders?.plan.skipped.map((s) => s.offset_min)).toEqual([1440]);
    expect(res.reminders?.created.length).toBe(2);
    // the defaults the server attached that are not part of the explicit choice are removed first
    const del = fake.calls.find((c) => c.name === 'reminders' && op(c, 'delete')) as Call;
    expect(del.ops.filter((o) => o.m === 'eq').map((o) => o.a)).toContainEqual(['is_default', true]);
    expect(op(del, 'not')).toEqual(['offset_min', 'in', '(1440,120,10)']);
  });

  it('no due date => no reminders; "none" spec => nothing inserted', async () => {
    const fake = fakeSupabase(echo);
    const ctx = makeCtx(fake, { now: () => NOW });
    const api = createTodosApi(ctx, createRemindersApi(ctx));
    expect((await api.create({ title: 'a' })).reminders).toBeNull();
    const none = await api.create({ title: 'b', dueAt: inMs(10 * 3_600_000), reminders: 'none' });
    expect(none.reminders?.created).toEqual([]);
    expect(fake.calls.some((c) => c.name === 'reminders' && op(c, 'upsert'))).toBe(false);
    expect(fake.calls.some((c) => c.name === 'reminders' && op(c, 'delete') && !op(c, 'not'))).toBe(true); // server defaults removed
  });

  it('rejects blank titles; setDone writes done_at', async () => {
    const fake = fakeSupabase(echo);
    const ctx = makeCtx(fake, { now: () => NOW });
    const api = createTodosApi(ctx, createRemindersApi(ctx));
    await expect(api.create({ title: '  ' })).rejects.toMatchObject({ code: 'validation' });
    await api.setDone('t1', true);
    expect(op(fake.calls[0] as Call, 'update')?.[0]).toEqual({ done: true, done_at: new Date(NOW).toISOString() });
    await api.setDone('t1', false);
    expect(op(fake.calls[1] as Call, 'update')?.[0]).toEqual({ done: false, done_at: null });
  });

  it('category names: not "전체", 1..40 chars', () => {
    expect(() => validateCategoryName('전체')).toThrow();
    expect(() => validateCategoryName('')).toThrow();
    expect(() => validateCategoryName('x'.repeat(41))).toThrow();
    expect(validateCategoryName(' 업무 ')).toBe('업무');
  });

  it('createCategory appends after the highest sort_order', async () => {
    const fake = fakeSupabase((c) => {
      if (op(c, 'insert')) return { data: op(c, 'insert')![0] };
      return { data: { sort_order: 4 } };
    });
    const ctx = makeCtx(fake);
    const cat = await createTodosApi(ctx, createRemindersApi(ctx)).createCategory('집안일');
    expect(cat).toMatchObject({ name: '집안일', sort_order: 5 });
  });

  it('reorderCategories numbers the categories in the order given', async () => {
    const fake = fakeSupabase(() => ({ data: null }));
    const ctx = makeCtx(fake);
    await createTodosApi(ctx, createRemindersApi(ctx)).reorderCategories(['c', 'a', 'b']);
    const written = fake.calls.map((c) => [(op(c, 'eq') as [string, string])[1], (op(c, 'update')![0] as { sort_order: number }).sort_order]);
    expect(written.sort()).toEqual([['a', 1], ['b', 2], ['c', 0]]);
  });

  it('reorderSlots gives the tasks the places they already held, in the new order', () => {
    const now = new Map([['a', -30], ['b', -20], ['c', -10]]);
    // c moved to the top: c takes -30, a -20, b -10
    expect(reorderSlots(['c', 'a', 'b'], now)).toEqual([['c', -30], ['a', -20], ['b', -10]]);
    // nothing moved: nothing written
    expect(reorderSlots(['a', 'b', 'c'], now)).toEqual([]);
  });

  it('reorderSlots breaks ties so equal places cannot undo the order, and skips unknown ids', () => {
    const now = new Map([['a', 5], ['b', 5], ['c', 5]]);
    expect(reorderSlots(['c', 'x', 'b', 'a'], now)).toEqual([['b', 6], ['a', 7]]);
  });

  it('reorder reads the current places then writes only the changed rows', async () => {
    const fake = fakeSupabase((c) => (op(c, 'select') ? { data: [{ id: 'a', sort_order: 1 }, { id: 'b', sort_order: 2 }] } : { data: null }));
    const ctx = makeCtx(fake);
    await createTodosApi(ctx, createRemindersApi(ctx)).reorder(['b', 'a']);
    const writes = fake.calls.filter((c) => op(c, 'update')).map((c) => [(op(c, 'eq') as [string, string])[1], (op(c, 'update')![0] as { sort_order: number }).sort_order]);
    expect(writes.sort()).toEqual([['a', 2], ['b', 1]]);
  });

  it('reorderCategories fails when one of the writes fails', async () => {
    const fake = fakeSupabase((c) => ((op(c, 'eq') as [string, string])[1] === 'b' ? { error: { message: 'boom' } } : { data: null }));
    const ctx = makeCtx(fake);
    await expect(createTodosApi(ctx, createRemindersApi(ctx)).reorderCategories(['a', 'b'])).rejects.toBeDefined();
  });
});

describe('reminders api', () => {
  it('confirmationText only speaks up when something was skipped', () => {
    const base = { schedule: [], rejected: [], remainingMs: 1, remainingText: 'x' };
    expect(confirmationText({ ...base, skipped: [], targetPassed: false })).toBeNull();
    expect(confirmationText({ ...base, skipped: [], targetPassed: true, remainingText: '이미 마감이 지났어요' })).toBe('이미 마감이 지났어요');
  });

  it('normalizeOffsets de-duplicates, rejects invalid, enforces max 5', () => {
    expect(normalizeOffsets([120, 120, 10])).toEqual([120, 10]);
    expect(() => normalizeOffsets([-1])).toThrow();
    expect(() => normalizeOffsets([1, 2, 3, 4, 5, 6])).toThrow(/reminder_limit|max/);
  });

  const target = { type: 'todo' as const, id: 't1', targetAt: inMs(10 * 24 * 3_600_000) };

  it('add: max 5 per item, no duplicates, inserts one row', async () => {
    const existing = (n: number, isDefault = false) =>
      Array.from({ length: n }, (_, i) => ({ id: `r${i}`, offset_min: (i + 1) * 7, is_default: isDefault }));
    let rows: unknown[] = existing(5);
    const fake = fakeSupabase((c) => {
      if (op(c, 'upsert')) return { data: op(c, 'upsert')![0] };
      return { data: rows };
    });
    const ctx = makeCtx(fake, { now: () => NOW });
    const api = createRemindersApi(ctx);
    await expect(api.add(target, 60)).rejects.toMatchObject({ code: 'reminder_limit_exceeded' });
    rows = existing(2);
    await expect(api.add(target, 7)).rejects.toMatchObject({ code: 'validation' });
    const out = await api.add(target, 60);
    expect(out.created).toHaveLength(1);
    expect(out.all).toHaveLength(3);
  });

  it('add: a full list with default reminders makes room (server evicts a default); same-offset default is taken over', async () => {
    const rows = [
      { id: 'a', offset_min: 120, is_default: true },
      ...[10, 30, 60, 1440].map((o, i) => ({ id: `u${i}`, offset_min: o, is_default: false })),
    ];
    const fake = fakeSupabase((c) => (op(c, 'upsert') ? { data: op(c, 'upsert')![0] } : { data: rows }));
    const api = createRemindersApi(makeCtx(fake, { now: () => NOW }));
    expect((await api.add(target, 5)).created).toHaveLength(1); // allowed, DB trigger drops the default
    const merged = await api.add(target, 120);
    expect(merged.created).toEqual([]);
    expect(merged.all.find((r) => r.id === 'a')?.is_default).toBe(false);
    const upd = fake.calls.find((c) => c.name === 'reminders' && op(c, 'update')) as Call;
    expect(op(upd, 'update')?.[0]).toEqual({ is_default: false });
  });

  it('add: a reminder time in the past is not created (NOTI-9)', async () => {
    const fake = fakeSupabase(() => ({ data: [] }));
    const ctx = makeCtx(fake, { now: () => NOW });
    const out = await createRemindersApi(ctx).add({ type: 'event', id: 'e1', targetAt: inMs(30 * 60_000) }, 120);
    expect(out.created).toEqual([]);
    expect(out.confirmation).toContain('30분 뒤 시작해요');
  });

  it('addCustom converts units and rejects bad input (NOTI-8)', async () => {
    const fake = fakeSupabase((c) => (op(c, 'upsert') ? { data: op(c, 'upsert')![0] } : { data: [] }));
    const ctx = makeCtx(fake, { now: () => NOW });
    const api = createRemindersApi(ctx);
    const out = await api.addCustom(target, 3, 'day');
    expect(out?.plan.schedule[0]?.offset_min).toBe(4320);
    expect(await api.addCustom(target, -1, 'hour')).toBeNull();
    expect(await api.addCustom(target, 1.5, 'hour')).toBeNull();
  });

  it('defaults: falls back to [120] without a row; setDefaults upserts', async () => {
    const fake = fakeSupabase((c) => (op(c, 'upsert') ? { data: { user_id: 'user-1', offsets_min: op(c, 'upsert')![0] } } : { data: null }));
    const ctx = makeCtx(fake, { now: () => NOW });
    const api = createRemindersApi(ctx);
    expect((await api.getDefaults()).offsets_min).toEqual([120]);
    await api.setDefaults([1440, 120, 1440]);
    expect(op(fake.calls[1] as Call, 'upsert')?.[0]).toEqual({ user_id: 'user-1', offsets_min: [1440, 120] });
  });
});

describe('bookmarks', () => {
  const bm = (id: string, over: Partial<Bookmark> = {}): Bookmark => ({
    id,
    user_id: 'user-1',
    category_id: null,
    url: `https://example.com/${id}`,
    title: id,
    description: null,
    thumbnail: null,
    is_read: false,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...over,
  });

  it('selectBookmarks: category, unread, search over title/description/url', () => {
    const list = [
      bm('a', { category_id: 'c1', title: 'React 19 소개', created_at: '2026-12-03T00:00:00Z' }),
      bm('b', { category_id: 'c2', is_read: true, description: 'Supabase realtime' }),
      bm('c', { url: 'https://news.test/ai', created_at: '2026-12-02T00:00:00Z' }),
    ];
    expect(selectBookmarks(list, { category: 'c1' }).map((b) => b.id)).toEqual(['a']);
    expect(selectBookmarks(list, { category: 'uncategorized' }).map((b) => b.id)).toEqual(['c']);
    expect(selectBookmarks(list, { unreadOnly: true }).map((b) => b.id)).toEqual(['a', 'c']);
    expect(selectBookmarks(list, { search: 'REALTIME' }).map((b) => b.id)).toEqual(['b']);
    expect(selectBookmarks(list, { search: 'news.test' }).map((b) => b.id)).toEqual(['c']);
    expect(selectBookmarks(list, { limit: 1 })).toHaveLength(1);
  });

  it('search builds an escaped or() filter', async () => {
    const fake = fakeSupabase(() => ({ data: [] }));
    const api = createBookmarksApi(makeCtx(fake));
    await api.list({ search: '50%_off "deal"', category: 'c1', unreadOnly: true });
    const call = fake.calls[0] as Call;
    expect(op(call, 'eq')).toEqual(['category_id', 'c1']);
    const filter = op(call, 'or')?.[0] as string;
    expect(filter).toContain('title.ilike."%50\\\\%\\\\_off \\"deal\\"%"');
    expect(filter.split(',')).toHaveLength(3);
  });

  it('create validates http(s) urls; merge moves then deletes the source', async () => {
    const fake = fakeSupabase((c) => {
      if (op(c, 'insert')) return { data: op(c, 'insert')![0] };
      if (c.name === 'bookmarks' && op(c, 'update')) return { data: [{ id: 'x' }, { id: 'y' }] };
      return { data: null };
    });
    const api = createBookmarksApi(makeCtx(fake));
    await expect(api.create({ url: 'javascript:alert(1)' })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.create({ url: 'nope' })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.create({ url: 'https://nope' })).rejects.toMatchObject({ code: 'validation' });
    expect(fake.calls).toHaveLength(0);
    expect((await api.create({ url: 'a.test/x' })).url).toBe('https://a.test/x');
    expect((await api.create({ url: 'https://a.test/x' })).url).toBe('https://a.test/x');
    fake.calls.length = 0;
    expect(await api.mergeCategories('from', 'into')).toBe(2);
    expect(fake.calls.map((c) => `${c.name}:${c.ops.map((o) => o.m).join('.')}`)).toEqual([
      'bookmarks:update.eq.select',
      'bookmark_categories:delete.eq',
    ]);
    await expect(api.mergeCategories('same', 'same')).rejects.toMatchObject({ code: 'validation' });
  });
});

describe('calendar api', () => {
  it('list uses overlap semantics; create validates the range and adds default reminders', async () => {
    const fake = fakeSupabase((c) => {
      if (c.name === 'reminder_defaults') return { data: { user_id: 'user-1', offsets_min: [120] } };
      if (op(c, 'upsert')) return { data: op(c, 'upsert')![0] };
      if (op(c, 'insert')) return { data: { id: 'e1', ...(op(c, 'insert')![0] as object) } };
      return { data: [] };
    });
    const ctx = makeCtx(fake, { now: () => NOW });
    const api = createCalendarApi(ctx, createRemindersApiFor(ctx));
    await api.list({ from: new Date('2026-12-01T00:00:00Z'), to: '2026-12-08T00:00:00.000Z' });
    const l = fake.calls[0] as Call;
    expect(op(l, 'lt')).toEqual(['start_at', '2026-12-08T00:00:00.000Z']);
    expect(op(l, 'gte')).toEqual(['end_at', '2026-12-01T00:00:00.000Z']);
    await expect(api.create({ title: 'x', startAt: inMs(1000), endAt: inMs(0) })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.create({ title: ' ', startAt: inMs(0), endAt: inMs(1) })).rejects.toMatchObject({ code: 'validation' });
    const res = await api.create({ title: '치과', startAt: inMs(24 * 3_600_000), endAt: inMs(25 * 3_600_000) });
    expect(res.event.title).toBe('치과');
    expect(res.reminders.created).toHaveLength(1);
  });

  it('update only sends provided fields', async () => {
    const fake = fakeSupabase((c) => ({ data: { id: 'e1', ...(op(c, 'update')![0] as object) } }));
    const ctx = makeCtx(fake);
    await createCalendarApi(ctx, createRemindersApiFor(ctx)).update('e1', { location: '강남', allDay: true });
    expect(op(fake.calls[0] as Call, 'update')?.[0]).toEqual({ location: '강남', all_day: true });
  });

  it('lists Google calendars with explicit columns, toggles sync and visibility', async () => {
    const fake = fakeSupabase((c) => (c.kind === 'invoke' ? { data: { ok: true } } : { data: [] }));
    const ctx = makeCtx(fake);
    const api = createCalendarApi(ctx, createRemindersApiFor(ctx));
    expect(await api.calendars()).toEqual([]);
    const list = fake.calls[0] as Call;
    expect(list.name).toBe('google_calendars');
    expect(op(list, 'select')?.[0]).toBe('user_id,calendar_id,summary,color,access_role,is_primary,selected,hidden,last_synced_at,sync_error');
    await api.setCalendarSelected('work@group.calendar.google.com', false);
    const upd = fake.calls[1] as Call;
    expect(op(upd, 'update')?.[0]).toEqual({ selected: false });
    expect(op(upd, 'eq')).toEqual(['calendar_id', 'work@group.calendar.google.com']);
    // the DB trigger syncs just that calendar: no full sync from the client
    expect(fake.calls).toHaveLength(2);
    await api.setCalendarHidden('work@group.calendar.google.com', true);
    expect(op(fake.calls[2] as Call, 'update')?.[0]).toEqual({ hidden: true });
  });

  it('googleStatus reads the token-free view; startGoogleOAuth demands an https url', async () => {
    let reply: unknown = null;
    const fake = fakeSupabase((c) => (c.kind === 'invoke' ? { data: reply } : { data: reply }));
    const ctx = makeCtx(fake);
    const api = createCalendarApi(ctx, createRemindersApiFor(ctx));
    expect(await api.googleStatus()).toEqual({ connected: false, account: null, canListCalendars: false });
    expect(fake.calls[0]?.name).toBe('google_accounts_public');
    reply = { user_id: 'user-1', google_email: 'a@gmail.com' };
    expect(await api.googleStatus()).toMatchObject({ connected: true, canListCalendars: false });
    reply = { user_id: 'user-1', google_email: 'a@gmail.com', can_list_calendars: true };
    expect((await api.googleStatus()).canListCalendars).toBe(true);
    reply = { url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1' };
    expect(await api.startGoogleOAuth('tarry://oauth')).toMatch(/^https:\/\/accounts\.google\.com/);
    const startCall = fake.calls[fake.calls.length - 1] as Call;
    expect(startCall.name).toBe('google-oauth/start');
    expect(op(startCall, 'opts')?.[0]).toEqual({ body: { redirect_uri: 'tarry://oauth' } });
    reply = { url: 'http://evil.test' };
    await expect(api.startGoogleOAuth('tarry://oauth')).rejects.toBeDefined();
  });
});

import type { ClientContext } from '../../src/types.js';
function createRemindersApiFor(ctx: ClientContext) {
  return createRemindersApi(ctx);
}

describe('bookmark preview', () => {
  const bm = (over: Partial<Bookmark> = {}): Bookmark => ({
    id: 'b1',
    user_id: 'user-1',
    category_id: null,
    url: 'https://a.test/',
    title: null,
    description: null,
    thumbnail: null,
    is_read: false,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...over,
  });
  const page = { url: 'https://a.test/', title: 'T', description: 'D', thumbnail: null, reason: null };
  const server = (preview: unknown) =>
    fakeSupabase((c) => {
      if (c.kind === 'invoke') return { data: preview };
      return { data: bm(op(c, 'update')![0] as Partial<Bookmark>) };
    });
  const patches = (fake: ReturnType<typeof server>) => fake.calls.filter((c) => c.name === 'bookmarks').map((c) => op(c, 'update')![0]);

  it('preview calls the edge function with the url', async () => {
    const fake = server(page);
    await expect(createBookmarksApi(makeCtx(fake)).preview('https://a.test/')).resolves.toEqual(page);
    expect(fake.calls[0]).toMatchObject({ kind: 'invoke', name: 'bookmark-preview' });
    expect(op(fake.calls[0]!, 'opts')?.[0]).toEqual({ body: { url: 'https://a.test/' } });
  });

  it('writes only the empty columns, and only while they are still empty', async () => {
    const fake = server(page);
    await expect(createBookmarksApi(makeCtx(fake)).fillPreview(bm({ title: 'mine' }))).resolves.not.toBeNull();
    expect(patches(fake)).toEqual([{ description: 'D' }]);
    expect(op(fake.calls.at(-1)!, 'is')).toEqual(['description', null]);
  });

  it('writes nothing when the preview is empty or every column is taken', async () => {
    const empty = server({ ...page, title: null, description: null, reason: 'timeout' });
    await expect(createBookmarksApi(makeCtx(empty)).fillPreview(bm())).resolves.toBeNull();
    expect(patches(empty)).toEqual([]);
    const full = server(page);
    await expect(createBookmarksApi(makeCtx(full)).fillPreview(bm({ title: 'a', description: 'b', thumbnail: 'c' }))).resolves.toBeNull();
    expect(full.calls).toHaveLength(0);
  });

  it('throws when a write fails, also after an earlier column was written', async () => {
    let writes = 0;
    const fake = fakeSupabase((c) => {
      if (c.kind === 'invoke') return { data: page };
      return ++writes === 1 ? { data: bm({ title: 'T' }) } : { error: { message: 'permission denied for table bookmarks', code: '42501' } };
    });
    await expect(createBookmarksApi(makeCtx(fake)).fillPreview(bm())).rejects.toMatchObject({ name: 'TarryError', message: 'permission denied for table bookmarks' });
    expect(writes).toBe(2);
  });

  it('returns null instead of throwing when the function is rate limited', async () => {
    const body = JSON.stringify({ error: 'rate_limited', message: 'slow down', retry_after_seconds: 7 });
    const fake = fakeSupabase(() => ({ error: { name: 'FunctionsHttpError', message: 'non-2xx', context: new Response(body, { status: 429 }) } }));
    const api = createBookmarksApi(makeCtx(fake));
    await expect(api.fillPreview(bm())).resolves.toBeNull();
    await expect(api.preview('https://a.test/')).rejects.toMatchObject({ code: 'rate_limited', details: { retry_after_seconds: 7 } });
  });
});

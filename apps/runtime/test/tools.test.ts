import { describe, expect, it } from 'vitest';
import { TARRY_CATALOG_ID } from '@tarry/a2ui';
import { callTool, TOOL_DEFS } from '../src/tools/handlers.js';
import { MAX_RENDER_FAILURES } from '../src/tools/render.js';
import { FakeSupabase } from './helpers/fake-supabase.js';
import { expectValidAgui } from './helpers/recording.js';
import { makeToolContext, USER } from './helpers/tool-context.js';

const parse = (r: { text: string }) => JSON.parse(r.text);

describe('create_todo / list_todos / complete_todo', () => {
  it('creates a todo with a local-time due date, category and default reminder', async () => {
    const { ctx, db } = makeToolContext();
    const r = await callTool(ctx, 'create_todo', { title: '우유 사기', due_at: '2026-12-06T18:00:00', category: '장보기' });
    expect(r.isError).toBeUndefined();
    const todo = db.tables.todos?.[0];
    expect(todo).toMatchObject({ user_id: USER, title: '우유 사기', due_at: '2026-12-06T09:00:00.000Z' }); // 18:00 KST
    expect(db.tables.todo_categories?.[0]).toMatchObject({ name: '장보기', sort_order: 0 });
    expect(todo?.category_id).toBe(db.tables.todo_categories?.[0]?.id);
    expect(db.tables.reminders).toEqual([expect.objectContaining({ target_type: 'todo', target_id: todo?.id, offset_min: 120, is_default: true })]);
    expect(parse(r)).toMatchObject({ title: '우유 사기', reminders: 1 });
  });

  it('honours the user reminder defaults and skips past reminders', async () => {
    const db = new FakeSupabase().seed('reminder_defaults', [{ user_id: USER, offsets_min: [10, 60 * 24 * 30] }]);
    const { ctx } = makeToolContext(db);
    await callTool(ctx, 'create_todo', { title: 'a', due_at: '2026-12-05T12:00:00+09:00' }); // 2h from NOW
    expect(db.tables.reminders).toHaveLength(1); // the 30-day offset is already past
    expect(db.tables.reminders?.[0]?.offset_min).toBe(10);
  });

  it('never creates the virtual "전체" category', async () => {
    const { ctx, db } = makeToolContext();
    await callTool(ctx, 'create_todo', { title: 'x', category: '전체' });
    expect(db.tables.todo_categories ?? []).toHaveLength(0);
    expect(db.tables.todos?.[0]?.category_id).toBeNull();
  });

  it('validates arguments with zod and reports precise errors', async () => {
    const { ctx, db } = makeToolContext();
    const r = await callTool(ctx, 'create_todo', { title: '' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('인자 오류');
    expect(db.tables.todos ?? []).toHaveLength(0);
    const bad = await callTool(ctx, 'create_todo', { title: 'x', due_at: '내일 3시' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('due_at');
  });

  it('lists open todos by default and completes by title', async () => {
    const { ctx, db } = makeToolContext();
    await callTool(ctx, 'create_todo', { title: '우유 사기' });
    await callTool(ctx, 'create_todo', { title: '빨래하기' });
    expect(parse(await callTool(ctx, 'list_todos', {})).count).toBe(2);

    const done = await callTool(ctx, 'complete_todo', { title: '우유' });
    expect(parse(done)).toMatchObject({ title: '우유 사기', done: true });
    expect(db.tables.todos?.find((t) => t.title === '우유 사기')).toMatchObject({ done: true, done_at: '2026-12-05T01:00:00.000Z' });
    const open = parse(await callTool(ctx, 'list_todos', {}));
    expect(open.todos.map((t: any) => t.title)).toEqual(['빨래하기']);
    expect(parse(await callTool(ctx, 'list_todos', { status: 'all' })).count).toBe(2);
  });

  it('saves a memo with the to-do and returns it when listing; without one the column is not named', async () => {
    const { ctx, db } = makeToolContext();
    await callTool(ctx, 'create_todo', { title: '장보기', memo: ' 우유\n계란 ' });
    await callTool(ctx, 'create_todo', { title: '빨래하기' });
    expect(db.tables.todos?.[0]).toMatchObject({ title: '장보기', memo: '우유\n계란' });
    expect('memo' in (db.tables.todos?.[1] ?? {})).toBe(false);
    const listed = parse(await callTool(ctx, 'list_todos', {})).todos as { title: string; memo?: string }[];
    expect(listed.find((t) => t.title === '장보기')?.memo).toBe('우유\n계란');
    expect('memo' in listed.find((t) => t.title === '빨래하기')!).toBe(false);
  });

  it('asks for an id when a title is ambiguous', async () => {
    const { ctx } = makeToolContext();
    await callTool(ctx, 'create_todo', { title: '책 사기' });
    await callTool(ctx, 'create_todo', { title: '책 반납' });
    const r = await callTool(ctx, 'complete_todo', { title: '책' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('여러 항목');
  });
});

describe('create_event / list_events', () => {
  it('lists an event with its memo (description)', async () => {
    const { ctx } = makeToolContext();
    await callTool(ctx, 'create_event', { title: '치과', start_at: '2026-12-06T15:00:00', description: '보험증 챙기기' });
    const listed = parse(await callTool(ctx, 'list_events', { from: '2026-12-06T00:00:00', to: '2026-12-07T00:00:00' }));
    expect(listed.events[0]).toMatchObject({ title: '치과', description: '보험증 챙기기' });
  });

  it('adds an event to another connected calendar by name, and says which calendars exist when the name is wrong', async () => {
    const db = new FakeSupabase().seed('google_calendars', [
      { user_id: USER, calendar_id: 'primary', summary: 'me@example.com', access_role: 'owner', is_primary: true, selected: true },
      { user_id: USER, calendar_id: 'fam@group.calendar.google.com', summary: '우리 가족', access_role: 'writer', is_primary: false, selected: true },
      { user_id: USER, calendar_id: 'holiday@group', summary: '대한민국의 휴일', access_role: 'reader', is_primary: false, selected: true },
      { user_id: USER, calendar_id: 'off@group', summary: '동호회', access_role: 'writer', is_primary: false, selected: false },
    ]);
    const { ctx } = makeToolContext(db);
    const r = await callTool(ctx, 'create_event', { title: '외식', start_at: '2026-12-06T18:00:00', calendar: '가족' });
    expect(r.isError).toBeUndefined();
    expect(db.tables.calendar_events?.[0]).toMatchObject({ title: '외식', calendar_id: 'fam@group.calendar.google.com' });

    await callTool(ctx, 'create_event', { title: '치과', start_at: '2026-12-06T15:00:00' });
    await callTool(ctx, 'create_event', { title: '운동', start_at: '2026-12-06T07:00:00', calendar: '내 캘린더' });
    expect('calendar_id' in (db.tables.calendar_events?.[1] ?? {})).toBe(false);
    expect('calendar_id' in (db.tables.calendar_events?.[2] ?? {})).toBe(false);

    const missing = await callTool(ctx, 'create_event', { title: 'x', start_at: '2026-12-06T15:00:00', calendar: '회사' });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain('우리 가족');
    const readOnly = await callTool(ctx, 'create_event', { title: 'x', start_at: '2026-12-06T15:00:00', calendar: '휴일' });
    expect(readOnly.text).toContain('보기 전용');
    const off = await callTool(ctx, 'create_event', { title: 'x', start_at: '2026-12-06T15:00:00', calendar: '동호회' });
    expect(off.text).toContain('꺼져');
    expect(db.tables.calendar_events).toHaveLength(3);

    const listed = parse(await callTool(ctx, 'list_events', { from: '2026-12-06T00:00:00', to: '2026-12-07T00:00:00' }));
    expect(listed.events.find((e: any) => e.title === '외식').calendar).toBe('우리 가족');
    expect('calendar' in listed.events.find((e: any) => e.title === '치과')).toBe(false);
  });

  it('creates a one-hour event from a local start time and plans reminders', async () => {
    const { ctx, db } = makeToolContext();
    const r = await callTool(ctx, 'create_event', { title: '치과', start_at: '2026-12-06T15:00:00' });
    expect(parse(r)).toMatchObject({ start_at: '2026-12-06T06:00:00.000Z', end_at: '2026-12-06T07:00:00.000Z', reminders: 1 });
    expect(db.tables.reminders?.[0]).toMatchObject({ target_type: 'event', offset_min: 120 });
  });

  it('rejects an end before the start', async () => {
    const { ctx, db } = makeToolContext();
    const r = await callTool(ctx, 'create_event', { title: 'x', start_at: '2026-12-06T15:00:00+09:00', end_at: '2026-12-06T14:00:00+09:00' });
    expect(r.isError).toBe(true);
    expect(db.tables.calendar_events ?? []).toHaveLength(0);
  });

  it('stores an all-day event as its dates (00:00 UTC, end exclusive) in the user time zone', async () => {
    const { ctx, db } = makeToolContext();
    // a bare date and a local midnight both mean 12-25 in Seoul (= 12-24 15:00 UTC as an instant)
    await callTool(ctx, 'create_event', { title: '크리스마스', start_at: '2026-12-25', all_day: true });
    await callTool(ctx, 'create_event', { title: '자정 입력', start_at: '2026-12-25T00:00:00', all_day: true });
    // multi-day: end_at is the last day (inclusive); a midnight end is read as exclusive
    await callTool(ctx, 'create_event', { title: '여행', start_at: '2026-12-28', end_at: '2026-12-30', all_day: true });
    await callTool(ctx, 'create_event', { title: '출장', start_at: '2026-12-28', end_at: '2026-12-31T00:00:00+09:00', all_day: true });
    const rows = Object.fromEntries((db.tables.calendar_events ?? []).map((e: any) => [e.title, [e.start_at, e.end_at, e.all_day]]));
    expect(rows['크리스마스']).toEqual(['2026-12-25T00:00:00.000Z', '2026-12-26T00:00:00.000Z', true]);
    expect(rows['자정 입력']).toEqual(['2026-12-25T00:00:00.000Z', '2026-12-26T00:00:00.000Z', true]);
    expect(rows['여행']).toEqual(['2026-12-28T00:00:00.000Z', '2026-12-31T00:00:00.000Z', true]);
    expect(rows['출장']).toEqual(['2026-12-28T00:00:00.000Z', '2026-12-31T00:00:00.000Z', true]);
  });

  it('lists all-day events by date so the agent does not read them as 09:00', async () => {
    const { ctx } = makeToolContext();
    await callTool(ctx, 'create_event', { title: '엄마 생신', start_at: '2026-12-07', all_day: true });
    const r = parse(await callTool(ctx, 'list_events', { from: '2026-12-06', to: '2026-12-10' }));
    expect(r.events).toEqual([expect.objectContaining({ title: '엄마 생신', all_day: true, first_date: '2026-12-07', last_date: '2026-12-07' })]);
    expect(r.events[0]).not.toHaveProperty('start_at');
  });

  it('lists events overlapping the window', async () => {
    const { ctx } = makeToolContext();
    await callTool(ctx, 'create_event', { title: '치과', start_at: '2026-12-06T15:00:00+09:00' });
    await callTool(ctx, 'create_event', { title: '먼 일정', start_at: '2027-03-01T15:00:00+09:00' });
    const r = parse(await callTool(ctx, 'list_events', {}));
    expect(r.events.map((e: any) => e.title)).toEqual(['치과']);
    const all = parse(await callTool(ctx, 'list_events', { to: '2027-12-31' }));
    expect(all.count).toBe(2);
  });
});

describe('save_bookmark / list_bookmarks', () => {
  it('saves with OG metadata and a category, deduplicating by url', async () => {
    const { ctx, db } = makeToolContext();
    const r = await callTool(ctx, 'save_bookmark', { url: 'https://react.dev/learn', category: '개발 > React' });
    expect(parse(r)).toMatchObject({ category: '개발 > React', duplicate: false, title: 'OG 제목' });
    expect(db.tables.bookmarks?.[0]).toMatchObject({ url: 'https://react.dev/learn', thumbnail: 'https://example.com/t.png', description: 'OG 설명' });
    const again = await callTool(ctx, 'save_bookmark', { url: 'https://react.dev/learn' });
    expect(parse(again).duplicate).toBe(true);
    expect(db.tables.bookmarks).toHaveLength(1);
  });

  it('falls back to 미분류 and the host name when OG fetch fails', async () => {
    const { ctx, db } = makeToolContext(undefined, {
      fetchOg: async (url) => ({ url, title: null, description: null, thumbnail: null, siteName: null, ok: false }),
    });
    await callTool(ctx, 'save_bookmark', { url: 'https://example.org/post' });
    expect(db.tables.bookmark_categories?.[0]?.name).toBe('미분류');
    expect(db.tables.bookmarks?.[0]?.title).toBe('example.org');
  });

  it('rejects non-http urls', async () => {
    const { ctx } = makeToolContext();
    expect((await callTool(ctx, 'save_bookmark', { url: 'file:///etc/passwd' })).isError).toBe(true);
    expect((await callTool(ctx, 'save_bookmark', { url: 'javascript:alert(1)' })).isError).toBe(true);
  });

  it('lists by category, search text and unread flag', async () => {
    const { ctx } = makeToolContext();
    await callTool(ctx, 'save_bookmark', { url: 'https://a.dev/1', title: 'React hooks', category: '개발 > React' });
    await callTool(ctx, 'save_bookmark', { url: 'https://b.dev/2', title: '맛집 지도', category: '여행' });
    expect(parse(await callTool(ctx, 'list_bookmarks', { category: '여행' })).bookmarks.map((b: any) => b.title)).toEqual(['맛집 지도']);
    expect(parse(await callTool(ctx, 'list_bookmarks', { query: 'hooks' })).count).toBe(1);
    expect(parse(await callTool(ctx, 'list_bookmarks', { unread_only: true })).count).toBe(2);
    expect(parse(await callTool(ctx, 'list_bookmarks', { category: '없는 카테고리' })).count).toBe(0);
  });
});

describe('tool registry', () => {
  it('rejects unknown tools and survives handler exceptions', async () => {
    const { ctx, db } = makeToolContext();
    expect((await callTool(ctx, 'rm_rf', {})).isError).toBe(true);
    db.injectError = () => ({ message: 'boom' });
    const r = await callTool(ctx, 'list_todos', {});
    expect(r.isError).toBe(true);
    expect(r.text).toContain('boom');
  });

  it('defines exactly the PRD tool set', () => {
    expect(TOOL_DEFS.map((t) => t.name).sort()).toEqual(
      [
        'add_mcp_server',
        'complete_todo',
        'confirm_action',
        'create_event',
        'create_todo',
        'gmail_draft',
        'gmail_read',
        'gmail_search',
        'gmail_send',
        'browser_fill_secret',
        'gov_doc_guide',
        'install_skill',
        'request_captcha',
        'request_identity',
        'list_bookmarks',
        'list_capabilities',
        'list_events',
        'list_todos',
        'read_archive_item',
        'read_wiki_page',
        'remove_mcp_server',
        'remove_skill',
        'render_ui',
        'save_bookmark',
        'save_note',
        'save_to_storage',
        'search_archive',
        'search_wiki',
        'update_note',
      ].sort(),
    );
  });
});

const surface = (id: string, text: string) => [
  { version: 'v0.9.1', createSurface: { surfaceId: id, catalogId: TARRY_CATALOG_ID } },
  { version: 'v0.9.1', updateComponents: { surfaceId: id, components: [{ id: 'root', component: 'Text', text }] } },
];

describe('render_ui retry loop (GUI-3)', () => {
  it('renders a valid surface and emits an ACTIVITY_SNAPSHOT', async () => {
    const { ctx, rec, render } = makeToolContext();
    const r = await callTool(ctx, 'render_ui', { messages: surface('s1', '안녕') });
    expect(r.isError).toBeUndefined();
    const ev = rec.envelopes.at(-1)!.event as any;
    expect(ev).toMatchObject({ type: 'ACTIVITY_SNAPSHOT', activityType: 'a2ui-surface', replace: true, messageId: 'msg-1' });
    expect(ev.content.surfaceId).toBe('s1');
    expect(ev.content.operations).toHaveLength(2);
    expect(expectValidAgui(rec.envelopes)).toEqual([]);
    expect(render.records().map((x) => x.surfaceId)).toEqual(['s1']);
  });

  it('returns validation errors so the model can retry, then succeeds', async () => {
    const { ctx, render, rec } = makeToolContext();
    const bad = [
      { version: 'v0.9.1', createSurface: { surfaceId: 's1', catalogId: TARRY_CATALOG_ID } },
      { version: 'v0.9.1', updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Text', text: 'x', color: 'red' }] } },
    ];
    const r1 = await callTool(ctx, 'render_ui', { messages: bad });
    expect(r1.isError).toBe(true);
    expect(r1.text).toContain('color');
    expect(r1.text).toContain(`남은 시도 ${MAX_RENDER_FAILURES - 1}회`);
    expect(rec.envelopes).toHaveLength(0); // nothing was emitted for the invalid attempt
    expect(render.store.has('s1')).toBe(false); // and nothing applied (atomic)

    const r2 = await callTool(ctx, 'render_ui', { messages: surface('s1', '고쳤어요') });
    expect(r2.isError).toBeUndefined();
    expect(render.fellBackToText).toBe(false);
  });

  it('falls back to text after two failures and refuses further UI', async () => {
    const { ctx, render, rec } = makeToolContext();
    const bad = { messages: [{ version: 'v0.9.1', createSurface: { surfaceId: 's1', catalogId: 'https://wrong' } }] };
    expect((await callTool(ctx, 'render_ui', bad)).text).toContain('남은 시도');
    const second = await callTool(ctx, 'render_ui', bad);
    expect(second.isError).toBe(true);
    expect(second.text).toContain('텍스트로만 답하세요');
    expect(render.fellBackToText).toBe(true);
    expect(render.failureCount).toBe(2);

    const third = await callTool(ctx, 'render_ui', { messages: surface('s2', 'late') });
    expect(third.isError).toBe(true);
    expect(third.text).toContain('꺼졌어요');
    expect(rec.envelopes).toHaveLength(0);
    expect(render.records()).toHaveLength(0);
  });

  it('activity content carries the operations of ALL surfaces of the run (snapshot replaces)', async () => {
    const { ctx, rec } = makeToolContext();
    await callTool(ctx, 'render_ui', { messages: surface('a', 'A') });
    await callTool(ctx, 'render_ui', { messages: surface('b', 'B') });
    const last = rec.envelopes.at(-1)!.event as any;
    expect(last.content.operations).toHaveLength(4);
    expect(last.content.operations.map((o: any) => (o.createSurface ?? o.updateComponents).surfaceId)).toEqual(['a', 'a', 'b', 'b']);
  });

  it('accumulates operations per surface across calls (late joiners replay them)', async () => {
    const { ctx, render, rec } = makeToolContext();
    await callTool(ctx, 'render_ui', { messages: surface('s1', 'a') });
    await callTool(ctx, 'render_ui', { messages: [{ version: 'v0.9.1', updateDataModel: { surfaceId: 's1', path: '/x', value: 1 } }] });
    const last = rec.envelopes.at(-1)!.event as any;
    expect(last.content.operations).toHaveLength(3);
    expect(last.content.dataModel).toEqual({ x: 1 });
    expect(render.records()[0]).toMatchObject({ surfaceId: 's1', dataModel: { x: 1 } });
  });

  it('stores an oversized surface in ui_surfaces and broadcasts a ref', async () => {
    const { ctx, rec, render } = makeToolContext();
    const db = new FakeSupabase();
    render.persistRef = async (surfaceId, event) => {
      const { data } = await db.from('ui_surfaces').insert({ surface_id: surfaceId, event }).select('id').single();
      return { table: 'ui_surfaces', id: data.id };
    };
    const huge = 'あ'.repeat(120_000); // 360 KB in UTF-8
    await callTool(ctx, 'render_ui', { messages: surface('big', huge) });
    await rec.hub.flush();
    const sent = rec.sent.at(-1) as any;
    expect(sent.ref).toEqual({ table: 'ui_surfaces', id: db.tables.ui_surfaces![0]!.id });
    expect(sent.event).toBeUndefined();
    // the row holds the complete AG-UI event in column `event`
    expect(db.tables.ui_surfaces![0]!.event).toMatchObject({ type: 'ACTIVITY_SNAPSHOT', activityType: 'a2ui-surface', content: { surfaceId: 'big' } });
    expect(JSON.stringify(sent).length).toBeLessThan(1000);
  });
});

describe('confirm_action (GUI-9)', () => {
  it('emits a ConfirmAction surface and blocks until the user approves', async () => {
    const { ctx, rec, confirm } = makeToolContext();
    const p = callTool(ctx, 'confirm_action', { title: '파일 삭제', description: 'build/ 폴더를 지워요', risk: 'high' });
    await new Promise((r) => setTimeout(r, 20));
    expect(confirm.size).toBe(1);
    const ev = rec.envelopes.at(-1)!.event as any;
    const comp = ev.content.operations[1].updateComponents.components[0];
    expect(comp).toMatchObject({ id: 'root', component: 'ConfirmAction', title: '파일 삭제', risk: 'high', confirm: '승인', cancel: '취소' });
    expect(confirm.resolve(ev.content.surfaceId, true)).toBe(true);
    const r = await p;
    expect(r.isError).toBeUndefined();
    expect(parse(r)).toMatchObject({ decision: 'approved' });
  });

  it('treats rejection and timeout as "do not run"', async () => {
    const { ctx, rec, confirm } = makeToolContext(undefined, { confirmTimeoutMs: 30 });
    const p = callTool(ctx, 'confirm_action', { title: 't', description: 'd' });
    await new Promise((r) => setTimeout(r, 10));
    confirm.resolve((rec.envelopes.at(-1)!.event as any).content.surfaceId, false);
    const rejected = await p;
    expect(rejected.isError).toBe(true);
    expect(parse(rejected).decision).toBe('rejected');

    const timedOut = await callTool(ctx, 'confirm_action', { title: 't', description: 'd' });
    expect(timedOut.isError).toBe(true);
    expect(parse(timedOut).decision).toBe('timeout');
  });

  it('unblocks when the run is aborted', async () => {
    const ac = new AbortController();
    const { ctx } = makeToolContext(undefined, { signal: ac.signal, confirmTimeoutMs: 60_000 });
    const p = callTool(ctx, 'confirm_action', { title: 't', description: 'd' });
    setTimeout(() => ac.abort(), 10);
    expect(parse(await p).decision).toBe('aborted');
  });

  it('ignores a decision for an unknown surface (stale card)', () => {
    const { confirm } = makeToolContext();
    expect(confirm.resolve('confirm-nope', true)).toBe(false);
  });
});

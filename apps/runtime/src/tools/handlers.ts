import { z } from 'zod';
import { allDayDates, allDayRange, DEFAULT_REMINDER_OFFSETS_MIN, isWritableCalendar, planReminders } from '@tarry/shared';
import { catalogOutline, renderUiInputSchema } from '@tarry/a2ui';
import { errMessage } from '../log.js';
import { normalizeDateTime, ymdInTz } from '../time.js';
import { normalizeCategory, saveBookmark } from './bookmarks.js';
import { defineTool, fail, ok, type ToolContext, type ToolDef } from './types.js';
import { rt } from '../i18n.js';
import { catalogTools } from './catalogTools.js';
import { askApproval } from './approval.js';
import { archiveTools } from './archive.js';
import { storageTools } from './storage.js';
import { gmailTools } from './gmail.js';
import { govTools } from './gov.js';

// ---- shared arg helpers ---------------------------------------------------

/** Date-time string: ISO with offset, or local time (interpreted in the user's timezone). */
const dateTimeArg = z.string().trim().min(8).max(40).describe('ISO 8601, e.g. 2026-12-06T15:00:00+09:00 (offset optional: local time)');
const limitArg = (def: number) => z.number().int().min(1).max(100).default(def);

function dt(ctx: ToolContext, value: string, field: string): { iso: string } | { error: string } {
  const iso = normalizeDateTime(value, ctx.timezone);
  return iso ? { iso } : { error: rt(ctx.lang, 'dateNotUnderstood', { field, value }) };
}

const json = (v: unknown) => JSON.stringify(v);

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const prevYmd = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * Stored range of an all-day event (00:00 UTC of its dates, end exclusive: see @tarry/shared calendar). Dates are read in
 * the user's time zone, so "2026-12-25" or "2026-12-25T00:00" in Seoul is the 25th, not the instant 12-24 15:00 UTC.
 * `end` is the last day (inclusive); an end at local midnight is read as exclusive (the day before).
 */
function allDayArgs(ctx: ToolContext, start: string, end: string | undefined): { start_at: string; end_at: string } | { error: string } {
  const dateOf = (value: string, field: string): { ymd: string; midnight: boolean } | { error: string } => {
    const v = value.trim();
    if (DATE_ONLY.test(v)) return { ymd: v, midnight: false };
    const r = dt(ctx, v, field);
    if ('error' in r) return r;
    const ymd = ymdInTz(r.iso, ctx.timezone);
    return { ymd, midnight: normalizeDateTime(`${ymd}T00:00:00`, ctx.timezone) === r.iso };
  };
  const s = dateOf(start, 'start_at');
  if ('error' in s) return s;
  let last = s.ymd;
  if (end) {
    const e = dateOf(end, 'end_at');
    if ('error' in e) return e;
    last = e.midnight && e.ymd > s.ymd ? prevYmd(e.ymd) : e.ymd;
    if (last < s.ymd) return { error: rt(ctx.lang, 'endBeforeStart') };
  }
  try {
    return allDayRange(s.ymd, last);
  } catch {
    return { error: rt(ctx.lang, 'dateNotUnderstood', { field: 'start_at', value: start }) };
  }
}

async function applyDefaultReminders(
  ctx: ToolContext,
  target: { type: 'todo' | 'event'; id: string; at: string; kind: 'due' | 'start' },
): Promise<number> {
  try {
    const { data } = await ctx.sb.from('reminder_defaults').select('offsets_min').eq('user_id', ctx.userId).maybeSingle();
    const offsets = data?.offsets_min ?? [...DEFAULT_REMINDER_OFFSETS_MIN];
    const plan = planReminders({ targetAt: target.at, now: ctx.now(), offsetsMin: offsets, kind: target.kind });
    if (plan.schedule.length === 0) return 0;
    const rows = plan.schedule.map((s) => ({
      user_id: ctx.userId,
      target_type: target.type,
      target_id: target.id,
      offset_min: s.offset_min,
      is_default: true,
    }));
    const { error } = await ctx.sb.from('reminders').insert(rows);
    return error ? 0 : rows.length;
  } catch {
    return 0; // reminders are best-effort; the todo/event itself already exists
  }
}

async function ensureTodoCategory(ctx: ToolContext, name: string): Promise<string | null> {
  const n = name.trim();
  if (!n || n === '전체' || n === 'All') return null;
  const { data: found } = await ctx.sb.from('todo_categories').select('id').eq('user_id', ctx.userId).eq('name', n).limit(1).maybeSingle();
  if (found) return found.id;
  const { data: last } = await ctx.sb
    .from('todo_categories')
    .select('sort_order')
    .eq('user_id', ctx.userId)
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();
  const { data, error } = await ctx.sb
    .from('todo_categories')
    .insert({ user_id: ctx.userId, name: n.slice(0, 40), sort_order: (last?.sort_order ?? -1) + 1 })
    .select('id')
    .single();
  if (error) throw new Error(`todo_categories: ${error.message}`);
  return data.id;
}

// ---- todos ----------------------------------------------------------------

const createTodo = defineTool({
  name: 'create_todo',
  description:
    '할 일(Todo)을 만든다. 마감이 있으면 due_at(ISO 8601)을 넣는다. "내일 오후 3시" 같은 한국어 표현은 현재 시각을 기준으로 직접 계산해서 넣는다.',
  schema: z.object({
    title: z.string().trim().min(1).max(200),
    due_at: dateTimeArg.optional(),
    category: z.string().trim().min(1).max(40).optional().describe('카테고리 이름 (없으면 새로 만든다)'),
    memo: z.string().trim().max(4000).optional().describe('할 일에 붙이는 메모 (세부 내용, 준비물 등)'),
  }),
  async handler(ctx, a) {
    let dueIso: string | null = null;
    if (a.due_at) {
      const r = dt(ctx, a.due_at, 'due_at');
      if ('error' in r) return fail(r.error);
      dueIso = r.iso;
    }
    const categoryId = a.category ? await ensureTodoCategory(ctx, a.category) : null;
    const { data, error } = await ctx.sb
      .from('todos')
      // the memo is only sent when there is one, so a to-do without it never names the column
      .insert({ user_id: ctx.userId, title: a.title, due_at: dueIso, category_id: categoryId, ...(a.memo ? { memo: a.memo } : {}) })
      .select('id,title,due_at')
      .single();
    if (error) return fail(rt(ctx.lang, 'todoSaveFailed', { error: error.message }));
    const reminders = dueIso ? await applyDefaultReminders(ctx, { type: 'todo', id: data.id, at: dueIso, kind: 'due' }) : 0;
    return ok(json({ id: data.id, title: data.title, due_at: data.due_at, category: a.category ?? null, ...(a.memo ? { memo: a.memo } : {}), reminders }));
  },
});

const listTodos = defineTool({
  name: 'list_todos',
  description: '할 일 목록을 조회한다. 기본은 완료하지 않은 항목.',
  schema: z.object({
    status: z.enum(['open', 'done', 'all']).default('open'),
    category: z.string().trim().min(1).optional(),
    due_before: dateTimeArg.optional(),
    limit: limitArg(30),
  }),
  async handler(ctx, a) {
    let q = ctx.sb.from('todos').select('id,title,due_at,done,category_id,memo').eq('user_id', ctx.userId);
    if (a.status !== 'all') q = q.eq('done', a.status === 'done');
    if (a.due_before) {
      const r = dt(ctx, a.due_before, 'due_before');
      if ('error' in r) return fail(r.error);
      q = q.lte('due_at', r.iso);
    }
    if (a.category) {
      const { data: cat } = await ctx.sb.from('todo_categories').select('id').eq('user_id', ctx.userId).eq('name', a.category).maybeSingle();
      if (!cat) return ok(json({ count: 0, todos: [] }));
      q = q.eq('category_id', cat.id);
    }
    const { data, error } = await q.order('due_at', { ascending: true, nullsFirst: false }).limit(a.limit);
    if (error) return fail(rt(ctx.lang, 'todoReadFailed', { error: error.message }));
    const { data: cats } = await ctx.sb.from('todo_categories').select('id,name').eq('user_id', ctx.userId);
    const names = new Map((cats ?? []).map((c) => [c.id, c.name]));
    const todos = (data ?? []).map((t) => ({
      id: t.id,
      title: t.title,
      due_at: t.due_at,
      done: t.done,
      category: t.category_id ? (names.get(t.category_id) ?? null) : null,
      ...(t.memo ? { memo: t.memo } : {}),
    }));
    return ok(json({ count: todos.length, todos }));
  },
});

const completeTodo = defineTool({
  name: 'complete_todo',
  description: '할 일을 완료 처리한다. id 또는 제목(일부)으로 지정한다. 제목이 여러 항목과 맞으면 후보를 돌려주니 id로 다시 호출한다.',
  schema: z.object({ id: z.guid().optional(), title: z.string().trim().min(1).optional() }),
  async handler(ctx, a) {
    if (!a.id && !a.title) return fail(rt(ctx.lang, 'idOrTitleNeeded'));
    let id = a.id;
    if (!id) {
      const { data, error } = await ctx.sb
        .from('todos')
        .select('id,title,due_at')
        .eq('user_id', ctx.userId)
        .eq('done', false)
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return fail(rt(ctx.lang, 'todoReadFailed', { error: error.message }));
      const needle = (a.title as string).toLowerCase();
      const hits = (data ?? []).filter((t) => t.title.toLowerCase().includes(needle));
      const exact = hits.filter((t) => t.title.toLowerCase() === needle);
      const pick = exact.length === 1 ? exact : hits;
      if (pick.length === 0) return fail(rt(ctx.lang, 'noOpenTodoMatches', { title: a.title ?? '' }));
      if (pick.length > 1) return fail(rt(ctx.lang, 'manyTodosMatch', { list: json(pick.slice(0, 10)) }));
      id = (pick[0] as { id: string }).id;
    }
    const { data, error } = await ctx.sb
      .from('todos')
      .update({ done: true, done_at: ctx.now().toISOString() })
      .eq('id', id)
      .eq('user_id', ctx.userId)
      .select('id,title')
      .maybeSingle();
    if (error) return fail(rt(ctx.lang, 'todoDoneFailed', { error: error.message }));
    if (!data) return fail(rt(ctx.lang, 'todoNotFound'));
    return ok(json({ id: data.id, title: data.title, done: true }));
  },
});

// ---- events ---------------------------------------------------------------

const createEvent = defineTool({
  name: 'create_event',
  description:
    '캘린더 일정을 만든다. end_at이 없으면 1시간짜리(종일이면 하루)로 만든다. "내일 3시 치과" 같은 표현은 현재 시각 기준으로 계산해서 start_at에 넣는다. 생일·기념일처럼 시간이 없는 일정은 all_day=true에 start_at을 날짜만(YYYY-MM-DD) 넣고, 여러 날이면 end_at에 마지막 날(포함)을 넣는다. 사용자가 연결된 다른 구글 캘린더(예: 가족, 회사, 공유받은 캘린더)를 말하면 calendar에 그 이름을 넣는다. 말하지 않으면 비워 둔다(내 캘린더).',
  schema: z.object({
    title: z.string().trim().min(1).max(200),
    start_at: dateTimeArg,
    end_at: dateTimeArg.optional(),
    all_day: z.boolean().default(false),
    description: z.string().max(2000).optional(),
    location: z.string().max(300).optional(),
    calendar: z.string().trim().min(1).max(200).optional(),
  }),
  async handler(ctx, a0) {
    const { calendar, ...a } = a0;
    let calendarId: string | undefined;
    if (calendar) {
      const found = await resolveCalendar(ctx, calendar);
      if ('error' in found) return fail(found.error);
      calendarId = found.calendarId;
    }
    return await createEventIn(ctx, a, calendarId);
  },
});

type CalendarChoice = { calendar_id: string; summary: string | null; access_role: string | null; is_primary: boolean; selected: boolean };

/** Name of a calendar as the user knows it. */
function calendarName(ctx: ToolContext, c: Pick<CalendarChoice, 'summary' | 'is_primary'>): string {
  return c.is_primary ? rt(ctx.lang, 'myCalendar') : (c.summary ?? '');
}

/**
 * Finds the connected calendar the user named: exact name first, then a partial match. Only calendars that are
 * switched on and that the user may write to count; otherwise the event could not reach Google.
 */
async function resolveCalendar(ctx: ToolContext, wanted: string): Promise<{ calendarId: string | undefined } | { error: string }> {
  const { data, error } = await ctx.sb
    .from('google_calendars')
    .select('calendar_id,summary,access_role,is_primary,selected')
    .eq('user_id', ctx.userId);
  if (error) return { error: rt(ctx.lang, 'eventReadFailed', { error: error.message }) };
  const all = (data ?? []) as CalendarChoice[];
  const usable = all.filter((c) => c.is_primary || (c.selected && isWritableCalendar(c as Parameters<typeof isWritableCalendar>[0])));
  const key = wanted.toLowerCase();
  const mine = ['primary', rt('ko', 'myCalendar'), rt('en', 'myCalendar').toLowerCase()];
  if (mine.includes(key)) return { calendarId: undefined };
  const names = usable.filter((c) => !c.is_primary).map((c) => ({ c, name: (c.summary ?? '').toLowerCase() }));
  const exact = names.filter((n) => n.name === key || n.c.calendar_id.toLowerCase() === key);
  const hits = exact.length ? exact : names.filter((n) => n.name.includes(key) || key.includes(n.name));
  const list = usable.map((c) => calendarName(ctx, c)).join(', ') || rt(ctx.lang, 'myCalendar');
  if (hits.length === 1) return { calendarId: hits[0]!.c.calendar_id };
  if (hits.length > 1) return { error: rt(ctx.lang, 'manyCalendarsMatch', { name: wanted, list: hits.map((h) => calendarName(ctx, h.c)).join(', ') }) };
  const readOnly = all.find((c) => !c.is_primary && (c.summary ?? '').toLowerCase().includes(key));
  if (readOnly) return { error: rt(ctx.lang, readOnly.selected ? 'calendarReadOnly' : 'calendarOff', { name: readOnly.summary ?? wanted, list }) };
  return { error: rt(ctx.lang, 'calendarNotFound', { name: wanted, list }) };
}

async function createEventIn(
  ctx: ToolContext,
  a: { title: string; start_at: string; end_at?: string; all_day: boolean; description?: string; location?: string },
  calendarId: string | undefined,
) {
  {
    if (a.all_day) {
      const range = allDayArgs(ctx, a.start_at, a.end_at);
      if ('error' in range) return fail(range.error);
      return await insertEvent(ctx, a, range.start_at, range.end_at, calendarId);
    }
    const s = dt(ctx, a.start_at, 'start_at');
    if ('error' in s) return fail(s.error);
    let endIso: string;
    if (a.end_at) {
      const e = dt(ctx, a.end_at, 'end_at');
      if ('error' in e) return fail(e.error);
      endIso = e.iso;
    } else {
      endIso = new Date(Date.parse(s.iso) + 3600_000).toISOString();
    }
    if (Date.parse(endIso) < Date.parse(s.iso)) return fail(rt(ctx.lang, 'endBeforeStart'));
    return await insertEvent(ctx, a, s.iso, endIso, calendarId);
  }
}

async function insertEvent(
  ctx: ToolContext,
  a: { title: string; all_day: boolean; description?: string; location?: string },
  startIso: string,
  endIso: string,
  calendarId?: string,
) {
  const { data, error } = await ctx.sb
    .from('calendar_events')
    .insert({
      user_id: ctx.userId,
      title: a.title,
      start_at: startIso,
      end_at: endIso,
      all_day: a.all_day,
      description: a.description ?? null,
      location: a.location ?? null,
      ...(calendarId ? { calendar_id: calendarId } : {}),
    })
    .select('id,title,start_at,end_at,all_day')
    .single();
  if (error) return fail(rt(ctx.lang, 'eventSaveFailed', { error: error.message }));
  const reminders = await applyDefaultReminders(ctx, { type: 'event', id: data.id, at: startIso, kind: 'start' });
  return ok(json({ ...forAgent(data), reminders, ...(calendarId ? { calendar_id: calendarId } : {}) }));
}

/** All-day events go to the agent as dates: their stored 00:00 UTC reads as 09:00 in Seoul. */
function forAgent<T extends { all_day?: boolean | null; start_at: string; end_at: string }>(e: T) {
  if (!e.all_day) return e;
  const { start_at, end_at, ...rest } = e;
  const { first, last } = allDayDates({ start_at, end_at });
  return { ...rest, first_date: first, last_date: last };
}

const listEvents = defineTool({
  name: 'list_events',
  description: '기간 안의 캘린더 일정을 조회한다. 기본은 지금부터 14일. 내 캘린더가 아닌 일정에는 calendar(캘린더 이름)가 붙는다.',
  schema: z.object({ from: dateTimeArg.optional(), to: dateTimeArg.optional(), limit: limitArg(50) }),
  async handler(ctx, a) {
    const fromIso = a.from ? dt(ctx, a.from, 'from') : { iso: ctx.now().toISOString() };
    if ('error' in fromIso) return fail(fromIso.error);
    const toIso = a.to ? dt(ctx, a.to, 'to') : { iso: new Date(Date.parse(fromIso.iso) + 14 * 24 * 3600_000).toISOString() };
    if ('error' in toIso) return fail(toIso.error);
    const { data, error } = await ctx.sb
      .from('calendar_events')
      .select('id,title,start_at,end_at,all_day,location,description,calendar_id')
      .eq('user_id', ctx.userId)
      .gte('end_at', fromIso.iso)
      .lte('start_at', toIso.iso)
      .order('start_at', { ascending: true })
      .limit(a.limit);
    if (error) return fail(rt(ctx.lang, 'eventReadFailed', { error: error.message }));
    const rows = (data ?? []) as Array<{ calendar_id?: string | null; start_at: string; end_at: string; all_day?: boolean | null }>;
    // only looked up when an event sits in another calendar; a failed lookup just leaves the name out
    const names = new Map<string, string>();
    if (rows.some((e) => e.calendar_id && e.calendar_id !== 'primary')) {
      const cals = await ctx.sb.from('google_calendars').select('calendar_id,summary').eq('user_id', ctx.userId);
      for (const c of (cals.data ?? []) as Array<{ calendar_id: string; summary: string | null }>) if (c.summary) names.set(c.calendar_id, c.summary);
    }
    const events = rows.map(({ calendar_id, ...e }) => {
      const name = calendar_id && calendar_id !== 'primary' ? names.get(calendar_id) : undefined;
      return { ...forAgent(e), ...(name ? { calendar: name } : {}) };
    });
    return ok(json({ count: events.length, events }));
  },
});

// ---- bookmarks ------------------------------------------------------------

const saveBookmarkTool = defineTool({
  name: 'save_bookmark',
  description:
    '링크를 북마크로 저장한다. 사용자가 저장/북마크/기억을 부탁했거나 나중에 보겠다고 했을 때만 쓴다(링크에 대한 질문에는 쓰지 않는다). 제목/설명/썸네일은 자동으로 가져온다. category는 "개발 > React"처럼 짧게(40자 이내); 없으면 "미분류".',
  schema: z.object({
    url: z.url({ protocol: /^https?$/ }),
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().max(1000).optional(),
    category: z.string().trim().min(1).max(60).optional(),
  }),
  async handler(ctx, a) {
    let meta: { title?: string | null; description?: string | null; thumbnail?: string | null } = {};
    if (!a.title || !a.description) {
      const og = await ctx.fetchOg(a.url);
      meta = og;
    }
    const saved = await saveBookmark(ctx.sb, ctx.userId, {
      url: a.url,
      meta,
      title: a.title ?? null,
      description: a.description ?? null,
      category: a.category ? normalizeCategory(a.category, ctx.lang) : null,
      lang: ctx.lang,
    });
    return ok(json(saved));
  },
});

const listBookmarks = defineTool({
  name: 'list_bookmarks',
  description: '저장한 북마크를 조회한다. category(정확한 이름), query(제목/주소/설명 검색), unread_only 로 거를 수 있다.',
  schema: z.object({
    category: z.string().trim().min(1).optional(),
    query: z.string().trim().min(1).optional(),
    unread_only: z.boolean().default(false),
    limit: limitArg(30),
  }),
  async handler(ctx, a) {
    let q = ctx.sb.from('bookmarks').select('id,url,title,description,is_read,category_id,created_at').eq('user_id', ctx.userId);
    if (a.unread_only) q = q.eq('is_read', false);
    if (a.category) {
      const { data: cat } = await ctx.sb.from('bookmark_categories').select('id').eq('user_id', ctx.userId).eq('name', a.category).maybeSingle();
      if (!cat) return ok(json({ count: 0, bookmarks: [] }));
      q = q.eq('category_id', cat.id);
    }
    const { data, error } = await q.order('created_at', { ascending: false }).limit(a.query ? 300 : a.limit);
    if (error) return fail(rt(ctx.lang, 'bookmarkReadFailed', { error: error.message }));
    const needle = a.query?.toLowerCase();
    const rows = (data ?? [])
      .filter((b) => !needle || `${b.title ?? ''} ${b.url} ${b.description ?? ''}`.toLowerCase().includes(needle))
      .slice(0, a.limit);
    const { data: cats } = await ctx.sb.from('bookmark_categories').select('id,name').eq('user_id', ctx.userId);
    const names = new Map((cats ?? []).map((c) => [c.id, c.name]));
    return ok(
      json({
        count: rows.length,
        bookmarks: rows.map((b) => ({
          id: b.id,
          url: b.url,
          title: b.title,
          is_read: b.is_read,
          category: b.category_id ? (names.get(b.category_id) ?? null) : null,
        })),
      }),
    );
  },
});

// ---- generative UI --------------------------------------------------------

const renderUi = defineTool({
  name: 'render_ui',
  description:
    '채팅 안에 카드/폼/차트 같은 UI(A2UI v0.9 surface)를 그린다. messages는 createSurface → updateComponents → (updateDataModel) 순서의 배열. ' +
    '검증에 실패하면 오류 목록이 돌아오니 고쳐서 다시 호출한다(최대 2회, 이후 텍스트로 답한다). 색/스타일은 지정하지 않는다.\n' +
    catalogOutline(),
  schema: z.object({ messages: z.array(z.unknown()).min(1) }),
  jsonSchema: renderUiInputSchema(),
  async handler(ctx, a) {
    return ctx.render.handle(a.messages);
  },
});

const confirmAction = defineTool({
  name: 'confirm_action',
  description:
    '삭제, PC 명령 실행, 외부 전송처럼 되돌리기 어려운 동작을 하기 전에 반드시 호출한다. 사용자에게 승인 카드를 보여주고 응답을 기다린다. ' +
    '결과가 "approved"일 때만 진행하고, "rejected"/"timeout"이면 하지 않는다.',
  schema: z.object({
    title: z.string().trim().min(1).max(100),
    description: z.string().trim().min(1).max(1000),
    risk: z.enum(['low', 'medium', 'high']).default('medium'),
    confirm_label: z.string().trim().min(1).max(20).optional().describe('button label, default "승인" / "Approve" in the user\'s language'),
    cancel_label: z.string().trim().min(1).max(20).optional().describe('button label, default "취소" / "Cancel" in the user\'s language'),
    timeout_sec: z.number().int().min(30).max(600).optional().describe('how long to wait for the user, in seconds (30..600); default is the usual wait'),
  }),
  async handler(ctx, a) {
    const asked = await askApproval(ctx, {
      title: a.title,
      description: a.description,
      risk: a.risk,
      confirm: a.confirm_label,
      cancel: a.cancel_label,
      timeoutMs: a.timeout_sec === undefined ? undefined : a.timeout_sec * 1000,
    });
    if ('error' in asked) return fail(rt(ctx.lang, 'confirmCardFailed', { error: asked.error }));
    const { decision, surfaceId } = asked;
    return decision === 'approved'
      ? ok(json({ decision: 'approved', surfaceId }))
      : fail(json({ decision, surfaceId, instruction: rt(ctx.lang, 'doNotRun') }));
  },
});

export const TOOL_DEFS: ReadonlyArray<ToolDef<z.ZodType>> = [
  renderUi,
  createTodo,
  listTodos,
  completeTodo,
  createEvent,
  listEvents,
  saveBookmarkTool,
  listBookmarks,
  confirmAction,
  ...catalogTools,
  ...archiveTools,
  ...storageTools,
  ...gmailTools,
  ...govTools,
] as unknown as ReadonlyArray<ToolDef<z.ZodType>>;

export const TOOL_NAMES = TOOL_DEFS.map((t) => t.name);

/** Validate args with the tool's zod schema, then run the handler. Never throws. */
export async function callTool(ctx: ToolContext, name: string, rawArgs: unknown) {
  const def = TOOL_DEFS.find((t) => t.name === name);
  if (!def) return fail(rt(ctx.lang, 'unknownTool', { name }));
  const parsed = def.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) return fail(rt(ctx.lang, 'badArguments', { error: z.prettifyError(parsed.error) }));
  try {
    return await def.handler(ctx, parsed.data);
  } catch (e) {
    return fail(rt(ctx.lang, 'toolFailed', { name, error: errMessage(e) }));
  }
}

/** JSON Schema advertised to engines (MCP `inputSchema` / Ollama function parameters). */
export function toolJsonSchema(def: ToolDef<z.ZodType>): Record<string, unknown> {
  if (def.jsonSchema) return def.jsonSchema;
  const { $schema: _s, ...rest } = z.toJSONSchema(def.schema, { io: 'input', target: 'draft-7' }) as Record<string, unknown>;
  return rest;
}

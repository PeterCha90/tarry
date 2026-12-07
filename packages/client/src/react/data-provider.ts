import { QueryObserver, type QueryClient, type QueryObserverResult } from '@tanstack/react-query';
import { buildAgentActionPayload, classifyAction, resolveActionContext, type Action } from '@tarry/a2ui';
import type { Bookmark, CalendarEvent, FileTransfer, Reminder, ReminderTargetType, Todo } from '@tarry/shared';
import type { TarryClient } from '../client.js';
import { selectBookmarks } from '../bookmarks.js';
import { deriveCoreStatus, type CoreStatus } from '../devices.js';
import { TarryError, describeError } from '../errors.js';
import type { SharedState } from '@tarry/shared';
import { qk } from './keys.js';
import { setBookmarkReadOptimistic } from './use-bookmarks.js';
import { setTodoDoneOptimistic } from './use-todos.js';
import { tr } from '../messages.js';

// ---- entity handles (useSyncExternalStore-friendly) ------------------------------------------------------------

export interface EntityState<T> {
  /** `missing`: query succeeded but the row does not exist (deleted). */
  status: 'loading' | 'ready' | 'missing' | 'error';
  data: T | null;
  error: unknown;
}

export interface EntityHandle<T> {
  subscribe(listener: () => void): () => void;
  /** Referentially stable until the data changes. */
  getSnapshot(): EntityState<T>;
}

const LOADING: EntityState<never> = { status: 'loading', data: null, error: null };

function toState<T>(r: QueryObserverResult<T | null>): EntityState<T> {
  if (r.isError) return { status: 'error', data: (r.data as T | null | undefined) ?? null, error: r.error };
  if (r.isPending) return LOADING;
  return r.data === null || r.data === undefined
    ? { status: 'missing', data: null, error: null }
    : { status: 'ready', data: r.data, error: null };
}

function makeHandle<T>(
  qc: QueryClient,
  key: readonly unknown[],
  fn: () => Promise<T | null>,
  select?: (data: T | null) => T | null,
): EntityHandle<T> {
  const observer = new QueryObserver<T | null, Error, T | null>(qc, {
    queryKey: key,
    queryFn: fn,
    ...(select ? { select } : {}),
  });
  let last = observer.getCurrentResult();
  let state = toState<T>(last);
  return {
    subscribe: (listener) => observer.subscribe(() => listener()),
    getSnapshot() {
      const r = observer.getCurrentResult();
      if (r !== last) {
        last = r;
        state = toState<T>(r);
      }
      return state;
    },
  };
}

// ---- list specs (UI-CATALOG section 9) ---------------------------------------------------------------------------

export interface TodoListSpec {
  categoryId?: string;
  filter?: 'today' | 'overdue' | 'week' | 'all';
  limit?: number;
}

export interface BookmarkListSpec {
  categoryId?: string;
  unreadOnly?: boolean;
  limit?: number;
}

export interface AgendaSpec {
  /** `YYYY-MM-DD` (local day). */
  date: string;
  /** 1-7 days, default 1. */
  days?: number;
}

const DAY_MS = 86_400_000;

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** `TodoList` content: open todos matching the filter, soonest due first. `all` also keeps done todos out. */
export function selectTodoListForCard(todos: readonly Todo[], spec: TodoListSpec, now: number): Todo[] {
  const filter = spec.filter ?? 'all';
  const dayStart = startOfLocalDay(now);
  const out = todos.filter((t) => {
    if (spec.categoryId && t.category_id !== spec.categoryId) return false;
    if (t.done) return false;
    if (filter === 'all') return true;
    if (t.due_at === null) return false;
    const due = Date.parse(t.due_at);
    if (filter === 'overdue') return due < now;
    if (filter === 'today') return due >= dayStart && due < dayStart + DAY_MS;
    return due >= dayStart && due < dayStart + 7 * DAY_MS; // week
  });
  out.sort((a, b) => {
    if (a.due_at === null && b.due_at === null) return Date.parse(b.created_at) - Date.parse(a.created_at);
    if (a.due_at === null) return 1;
    if (b.due_at === null) return -1;
    return Date.parse(a.due_at) - Date.parse(b.due_at);
  });
  return spec.limit ? out.slice(0, spec.limit) : out;
}

export function agendaRange(spec: AgendaSpec): { from: string; to: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(spec.date);
  if (!m) throw new TarryError('validation', `invalid agenda date "${spec.date}"`);
  const from = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  const days = Math.min(7, Math.max(1, spec.days ?? 1));
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days, 0, 0, 0, 0);
  return { from: from.toISOString(), to: to.toISOString() };
}

// ---- Core status handle ------------------------------------------------------------------------------------------

export interface CoreView extends CoreStatus {
  shared: SharedState;
}

// ---- action dispatch ---------------------------------------------------------------------------------------------

export interface DispatchActionRequest {
  action: Action;
  surfaceId: string;
  /** Data model of the surface (user input bound with `bind`). */
  dataModel?: unknown;
  /** List-template scope for relative bindings. */
  scope?: unknown;
  /** Conversation the surface lives in (agent actions become jobs of this conversation). */
  conversationId: string | null;
}

export type DispatchResult =
  | { ok: true; target: 'local'; /** Short Korean confirmation to toast (e.g. NOTI-9 "1시간 뒤 마감이에요"). */ message?: string }
  | { ok: true; target: 'agent'; jobId?: string }
  | { ok: false; target: 'local' | 'agent'; error: string };

export interface DataProviderDeps {
  client: TarryClient;
  queryClient: QueryClient;
  /** `open.url`: open in the external browser (only https URLs reach this). */
  openUrl: (url: string) => void | Promise<void>;
  /** `open.screen`: navigate to an app screen (`todo`, `calendar`, ...). */
  openScreen: (screen: string, params?: Record<string, unknown>) => void;
}

/**
 * What the A2UI renderers (PC: React, mobile: React Native) need from the app: live entity data for the
 * ID-only cards (GUI-8) and action execution (GUI-10: local actions run without the Core PC).
 */
export interface TarryDataProvider {
  todo(id: string): EntityHandle<Todo>;
  todoList(spec: TodoListSpec): EntityHandle<Todo[]>;
  event(id: string): EntityHandle<CalendarEvent>;
  eventsByIds(ids: readonly string[]): EntityHandle<CalendarEvent[]>;
  agenda(spec: AgendaSpec): EntityHandle<CalendarEvent[]>;
  bookmark(id: string): EntityHandle<Bookmark>;
  bookmarkList(spec: BookmarkListSpec): EntityHandle<Bookmark[]>;
  reminders(type: ReminderTargetType, targetId: string): EntityHandle<Reminder[]>;
  fileTransfer(id: string): EntityHandle<FileTransfer>;
  /** Core online state + runtime shared state (`EngineStatus`). */
  core(): { subscribe(l: () => void): () => void; getSnapshot(): CoreView };
  /** Run a local action in the app, or turn an agent action into an `agent_jobs` row. */
  dispatchAction(req: DispatchActionRequest): Promise<DispatchResult>;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

export function createTarryDataProvider(deps: DataProviderDeps): TarryDataProvider {
  const { client, queryClient: qc } = deps;
  const cache = new Map<string, EntityHandle<never>>();
  const memo = <T>(id: string, make: () => EntityHandle<T>): EntityHandle<T> => {
    let h = cache.get(id);
    if (!h) {
      h = make() as unknown as EntityHandle<never>;
      cache.set(id, h);
    }
    return h as unknown as EntityHandle<T>;
  };

  async function runLocal(name: string, ctx: Record<string, unknown>): Promise<DispatchResult> {
    switch (name) {
      case 'todo.toggle': {
        const id = str(ctx.todoId);
        if (!id) throw new TarryError('validation', 'todoId is required');
        let done = typeof ctx.done === 'boolean' ? ctx.done : undefined;
        if (done === undefined) {
          const current =
            qc.getQueryData<Todo | null>(qk.todo(id)) ??
            qc.getQueryData<Todo[]>(qk.todoList)?.find((t) => t.id === id) ??
            (await client.todos.get(id));
          if (!current) throw new TarryError('validation', tr(client.language.get(), 'todoNotFound'));
          done = !current.done;
        }
        await setTodoDoneOptimistic(qc, client, id, done);
        return { ok: true, target: 'local' };
      }
      case 'todo.create': {
        const res = await client.todos.create({
          title: str(ctx.title) ?? '',
          categoryId: str(ctx.categoryId) ?? null,
          dueAt: str(ctx.dueAt) ?? null,
        });
        void qc.invalidateQueries({ queryKey: qk.todos });
        return { ok: true, target: 'local', message: res.reminders?.confirmation ?? tr(client.language.get(), 'todoAdded') };
      }
      case 'event.create': {
        const startAt = str(ctx.startAt);
        if (!startAt) throw new TarryError('validation', 'startAt is required');
        const endAt = str(ctx.endAt) ?? new Date(Date.parse(startAt) + 3_600_000).toISOString();
        const res = await client.calendar.create({
          title: str(ctx.title) ?? '',
          startAt,
          endAt,
          allDay: ctx.allDay === true,
          description: str(ctx.description) ?? null,
          location: str(ctx.location) ?? null,
        });
        void qc.invalidateQueries({ queryKey: qk.calendar });
        return { ok: true, target: 'local', message: res.reminders.confirmation ?? tr(client.language.get(), 'eventAdded') };
      }
      case 'event.update': {
        const id = str(ctx.eventId);
        if (!id) throw new TarryError('validation', 'eventId is required');
        await client.calendar.update(id, {
          ...(str(ctx.title) ? { title: str(ctx.title) as string } : {}),
          ...(str(ctx.startAt) ? { startAt: str(ctx.startAt) as string } : {}),
          ...(str(ctx.endAt) ? { endAt: str(ctx.endAt) as string } : {}),
          ...(typeof ctx.allDay === 'boolean' ? { allDay: ctx.allDay } : {}),
          ...(typeof ctx.description === 'string' ? { description: ctx.description } : {}),
          ...(typeof ctx.location === 'string' ? { location: ctx.location } : {}),
        });
        void qc.invalidateQueries({ queryKey: qk.calendar });
        return { ok: true, target: 'local', message: tr(client.language.get(), 'eventUpdated') };
      }
      case 'bookmark.markRead': {
        const id = str(ctx.bookmarkId);
        if (!id) throw new TarryError('validation', 'bookmarkId is required');
        await setBookmarkReadOptimistic(qc, client, id, ctx.isRead === false ? false : true);
        return { ok: true, target: 'local' };
      }
      case 'open.url': {
        const url = str(ctx.url);
        if (!url || !/^https:\/\//i.test(url)) throw new TarryError('validation', 'only https links can be opened');
        await deps.openUrl(url);
        return { ok: true, target: 'local' };
      }
      case 'open.screen': {
        const screen = str(ctx.screen);
        if (!screen) throw new TarryError('validation', 'screen is required');
        const { screen: _s, ...params } = ctx;
        deps.openScreen(screen, params);
        return { ok: true, target: 'local' };
      }
      default:
        throw new TarryError('unsupported', `unknown local action ${name}`);
    }
  }

  return {
    todo: (id) => memo(`todo:${id}`, () => makeHandle<Todo>(qc, qk.todo(id), () => client.todos.get(id))),

    todoList: (spec) =>
      memo(`todoList:${JSON.stringify(spec)}`, () =>
        makeHandle<Todo[]>(
          qc,
          qk.todoList,
          () => client.todos.list(),
          (all) => (all ? selectTodoListForCard(all, spec, client.ctx.now()) : all),
        ),
      ),

    event: (id) => memo(`event:${id}`, () => makeHandle<CalendarEvent>(qc, qk.event(id), () => client.calendar.get(id))),

    eventsByIds: (ids) =>
      memo(`events:${ids.join(',')}`, () =>
        makeHandle<CalendarEvent[]>(qc, [...qk.calendar, 'ids', ...ids], async () =>
          (await Promise.all(ids.map((id) => client.calendar.get(id)))).filter((e): e is CalendarEvent => e !== null),
        ),
      ),

    agenda: (spec) => {
      const range = agendaRange(spec);
      return memo(`agenda:${range.from}:${range.to}`, () =>
        makeHandle<CalendarEvent[]>(qc, qk.events(range.from, range.to), () => client.calendar.list(range)),
      );
    },

    bookmark: (id) =>
      memo(`bookmark:${id}`, () => makeHandle<Bookmark>(qc, qk.bookmark(id), () => client.bookmarks.get(id))),

    bookmarkList: (spec) =>
      memo(`bookmarkList:${JSON.stringify(spec)}`, () =>
        makeHandle<Bookmark[]>(
          qc,
          qk.bookmarkList,
          () => client.bookmarks.list(),
          (all) =>
            all
              ? selectBookmarks(all, {
                  category: spec.categoryId,
                  unreadOnly: spec.unreadOnly,
                  limit: spec.limit,
                })
              : all,
        ),
      ),

    reminders: (type, targetId) =>
      memo(`reminders:${type}:${targetId}`, () =>
        makeHandle<Reminder[]>(qc, qk.remindersFor(type, targetId), () => client.reminders.list(type, targetId)),
      ),

    fileTransfer: (id) =>
      memo(`file:${id}`, () => makeHandle<FileTransfer>(qc, qk.transfer(id), () => client.files.getTransfer(id))),

    core() {
      return memo('core', () => {
        const devicesObserver = new QueryObserver(qc, {
          queryKey: [...qk.deviceList, false],
          queryFn: () => client.devices.list({ includeRevoked: false }),
        });
        let lastDevices = devicesObserver.getCurrentResult().data;
        let lastShared = client.live.getSnapshot().shared;
        let view: CoreView = {
          ...deriveCoreStatus(lastDevices ?? [], client.ctx.now()),
          shared: lastShared,
        };
        const handle = {
          subscribe(listener: () => void) {
            const offDevices = devicesObserver.subscribe(() => listener());
            const offLive = client.live.subscribe(listener);
            return () => {
              offDevices();
              offLive();
            };
          },
          getSnapshot(): CoreView {
            const devices = devicesObserver.getCurrentResult().data;
            const shared = client.live.getSnapshot().shared;
            if (devices !== lastDevices || shared !== lastShared) {
              lastDevices = devices;
              lastShared = shared;
              view = { ...deriveCoreStatus(devices ?? [], client.ctx.now()), shared };
            }
            return view;
          },
        };
        return handle as unknown as EntityHandle<never>;
      }) as unknown as { subscribe(l: () => void): () => void; getSnapshot(): CoreView };
    },

    async dispatchAction(req) {
      const cls = classifyAction(req.action);
      const target = cls.target;
      try {
        if (cls.target === 'local') {
          const ctx = resolveActionContext(req.action, req.dataModel, req.scope);
          return await runLocal(req.action.event.name, ctx);
        }
        if (cls.jobKind === 'memory_delete') {
          const ctx = resolveActionContext(req.action, req.dataModel, req.scope);
          const pagePath = str(ctx.pagePath);
          if (!pagePath) throw new TarryError('validation', 'pagePath is required');
          await client.memory.delete(pagePath);
          void qc.invalidateQueries({ queryKey: qk.memory });
          return { ok: true, target: 'agent' };
        }
        const payload = buildAgentActionPayload(req.action, req.surfaceId, req.dataModel, req.scope);
        const job = await client.chat.sendAgentAction({
          conversationId: req.conversationId,
          action: { action: payload.action, surfaceId: payload.surfaceId, context: payload.context },
        });
        void qc.invalidateQueries({ queryKey: qk.jobs });
        return { ok: true, target: 'agent', jobId: job.id };
      } catch (e) {
        return { ok: false, target, error: e instanceof TarryError && e.code === 'validation' ? e.message : describeError(e, client.language.get()) };
      }
    },
  };
}

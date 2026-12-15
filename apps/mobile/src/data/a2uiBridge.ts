/**
 * Bridge between `@tarry/client` and the `@tarry/a2ui-native` renderer: the renderer wants synchronous getters
 * (cache reads) plus one `subscribe`; the client owns the TanStack cache and the signed-job dispatch.
 */
import { QueryObserver, hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type { Action } from '@tarry/a2ui';
import type { ActionContext, TarryDataProvider as NativeDataProvider } from '@tarry/a2ui-native';
import { createTarryDataProvider, qk } from '@tarry/client/react';
import type { TarryClient } from '@tarry/client';
import { OFFERED_ENGINES, type Bookmark, type CalendarEvent, type Device, type FileTransfer, type Reminder, type Todo } from '@tarry/shared';
import type { CoreStatus, Store } from './ports';
import { t } from '@/i18n';

export interface A2uiHost {
  dataProvider: NativeDataProvider;
  /** Runs an action of a rendered surface. Resolves with a short Korean message to toast (or an error). */
  dispatch(action: Action, ctx: ActionContext, conversationId: string | null): Promise<{ ok: true; message?: string } | { ok: false; error: string }>;
  dispose(): void;
}

export interface A2uiHostDeps {
  client: TarryClient;
  queryClient: QueryClient;
  core: Store<CoreStatus>;
  openUrl: (url: string) => void | Promise<void>;
  openScreen: (screen: string, params?: Record<string, unknown>) => void;
}

const SCREEN_PRIMITIVES = new Set(['string', 'number', 'boolean']);

export function createA2uiHost({ client, queryClient: qc, core, openUrl, openScreen }: A2uiHostDeps): A2uiHost {
  const clientProvider = createTarryDataProvider({ client, queryClient: qc, openUrl, openScreen });

  // ---- cache watcher: a getter starts observing its query; any change notifies the renderer -------------------
  const offs = new Map<string, () => void>();
  const listeners = new Set<() => void>();
  const notify = () => [...listeners].forEach((l) => l());

  function watch<T>(key: QueryKey, fn: () => Promise<T>): T | undefined {
    const hash = hashKey(key);
    if (!offs.has(hash)) {
      const observer = new QueryObserver<T>(qc, { queryKey: key, queryFn: fn });
      offs.set(
        hash,
        observer.subscribe(() => notify()),
      );
    }
    return qc.getQueryData<T>(key);
  }

  // Sign-out empties the cache (`removeQueries`). An observer stays tied to its removed query, so it is dropped
  // here and the next read of that key starts a new one; otherwise the card would stay on "loading" for good.
  const offCache = qc.getQueryCache().subscribe((event) => {
    if (event.type !== 'removed') return;
    const off = offs.get(event.query.queryHash);
    if (!off) return;
    offs.delete(event.query.queryHash);
    off();
    notify();
  });
  // EngineStatus cards read the Core state, which is not a query
  const offCore = core.subscribe(notify);

  const range = (r: { from: string; to: string }) => watch<CalendarEvent[]>(qk.events(r.from, r.to), () => client.calendar.list(r));

  const dataProvider: NativeDataProvider = {
    getTodo(id) {
      const one = watch<Todo | null>(qk.todo(id), () => client.todos.get(id));
      if (one !== undefined) return one;
      return qc.getQueryData<Todo[]>(qk.todoList)?.find((t) => t.id === id);
    },
    getEvent(id) {
      return watch<CalendarEvent | null>(qk.event(id), () => client.calendar.get(id));
    },
    getBookmark(id) {
      const one = watch<Bookmark | null>(qk.bookmark(id), () => client.bookmarks.get(id));
      if (one !== undefined) return one;
      return qc.getQueryData<Bookmark[]>(qk.bookmarkList)?.find((b) => b.id === id);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    listTodos: (q) => {
      const all = watch<Todo[]>(qk.todoList, () => client.todos.list());
      return q.categoryId ? all?.filter((t) => t.category_id === q.categoryId) : all;
    },
    listBookmarks: (q) => {
      const all = watch<Bookmark[]>(qk.bookmarkList, () => client.bookmarks.list());
      return q.categoryId ? all?.filter((b) => b.category_id === q.categoryId) : all;
    },
    listEvents: (r) => range(r),
    getCategoryName(kind, id) {
      if (kind === 'todo') return watch(qk.todoCategories, () => client.todos.listCategories())?.find((c) => c.id === id)?.name;
      return watch(qk.bookmarkCategories, () => client.bookmarks.listCategories())?.find((c) => c.id === id)?.name;
    },
    getReminders: (type, id) => watch<Reminder[]>(qk.remindersFor(type, id), () => client.reminders.list(type, id)),
    getFileTransfer(id) {
      return watch<FileTransfer | null>(qk.transfer(id), () => client.files.getTransfer(id));
    },
    getDeviceName(id) {
      return watch<Device[]>([...qk.deviceList, false], () => client.devices.list({ includeRevoked: false }))?.find((d) => d.id === id)?.name;
    },
    getEngineStatus() {
      const c = core.getSnapshot();
      return {
        coreOnline: c.online,
        engines: OFFERED_ENGINES.map((id) => ({ id, available: c.availableEngines.includes(id) })),
      };
    },
    async updateTodoDue(todoId, dueAt) {
      await client.todos.update(todoId, { due_at: dueAt });
      await qc.invalidateQueries({ queryKey: qk.todos });
    },
    async addReminder(type, targetId, offsetMin) {
      const targetAt = type === 'todo' ? (await client.todos.get(targetId))?.due_at : (await client.calendar.get(targetId))?.start_at;
      if (!targetAt) return;
      await client.reminders.add({ type, id: targetId, targetAt }, offsetMin);
      await qc.invalidateQueries({ queryKey: qk.reminders });
    },
    async removeReminder(reminderId) {
      await client.reminders.remove(reminderId);
      await qc.invalidateQueries({ queryKey: qk.reminders });
    },
  };

  return {
    dataProvider,
    async dispatch(action, ctx, conversationId) {
      try {
        if (ctx.target === 'agent' && ctx.payload && action.event.name !== 'memory.forget') {
          // approve / reject (ConfirmAction), agent.send ...: a signed job whose context was resolved by the renderer
          const job = await client.chat.sendAgentAction({
            conversationId,
            action: { action: ctx.payload.action, surfaceId: ctx.payload.surfaceId, context: ctx.payload.context },
          });
          void qc.invalidateQueries({ queryKey: qk.jobs });
          void job;
          return { ok: true };
        }
        // local actions + memory.forget: the renderer already resolved bindings (incl. list-item scope), so hand
        // the client plain literals
        const context: Record<string, string | number | boolean | null> = {};
        for (const [k, v] of Object.entries(ctx.values)) {
          if (v === null || SCREEN_PRIMITIVES.has(typeof v)) context[k] = v as string | number | boolean | null;
        }
        const literal: Action = { event: { name: action.event.name, context } };
        const res = await clientProvider.dispatchAction({ action: literal, surfaceId: ctx.surfaceId, dataModel: ctx.dataModel, conversationId });
        if (!res.ok) return { ok: false, error: res.error };
        return { ok: true, ...('message' in res && res.message ? { message: res.message } : {}) };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : t('common.unknownError') };
      }
    },
    dispose() {
      offCache();
      offCore();
      offs.forEach((off) => off());
      offs.clear();
      listeners.clear();
    },
  };
}

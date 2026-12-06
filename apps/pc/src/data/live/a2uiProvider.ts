/**
 * Bridges `@tarry/client/react` `createTarryDataProvider` (entity handles + action dispatch) to the
 * synchronous `TarryDataProvider` that `@tarry/a2ui-react` renders with (GUI-8: cards only receive ids).
 *
 * The renderer calls getters during render, so getters must return a stable reference while the row is
 * unchanged. Each getter lazily subscribes the underlying query once (which also starts the fetch) and
 * forwards every change to the renderer's single `subscribe` listener set.
 */
import type { QueryClient } from '@tanstack/react-query';
import { createTarryDataProvider, qk, type DataProviderDeps, type TarryDataProvider as SdkDataProvider } from '@tarry/client/react';
import type { TarryDataProvider as A2uiProvider } from '@tarry/a2ui-react';
import type { Bookmark, BookmarkCategory, CalendarEvent, Device, Todo, TodoCategory } from '@tarry/shared';
import type { Store } from '../ports';
import { queryStore, type QueryState } from './stores';

type Handle<T> = { subscribe(l: () => void): () => void; getSnapshot(): T };

export interface A2uiBridge {
  /** For `A2uiSurface provider=`. */
  provider: A2uiProvider;
  /** The SDK provider: `dispatchAction` runs local actions and turns agent actions into signed jobs. */
  sdkProvider: SdkDataProvider;
  dispose(): void;
}

const EMPTY: readonly never[] = [];
const ENGINES = ['claude-code', 'codex', 'ollama'] as const;

export function createA2uiBridge(deps: DataProviderDeps): A2uiBridge {
  const { client: sdk, queryClient: qc } = deps;
  const sdkProvider = createTarryDataProvider(deps);
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const offs = new Map<unknown, () => void>();

  /** Subscribe once per handle/store (starts its query) and forward changes. */
  function watch<H extends Handle<unknown>>(h: H): H {
    if (!offs.has(h)) offs.set(h, h.subscribe(notify));
    return h;
  }

  const stores = new Map<string, Store<QueryState<unknown>>>();
  function store<T>(key: string, queryKey: readonly unknown[], fn: () => Promise<T>): QueryState<T> {
    let s = stores.get(key) as Store<QueryState<T>> | undefined;
    if (!s) {
      s = queryStore(qc, queryKey, fn);
      stores.set(key, s as Store<QueryState<unknown>>);
    }
    return watch(s).getSnapshot();
  }

  // filtered lists keep their reference until the source list changes
  const filtered = new Map<string, { src: unknown; out: readonly unknown[] }>();
  function memoFilter<T>(key: string, src: readonly T[], pick: (x: T) => boolean): readonly T[] {
    const hit = filtered.get(key);
    if (hit && hit.src === src) return hit.out as readonly T[];
    const out = src.filter(pick);
    filtered.set(key, { src, out });
    return out;
  }

  const todos = () => store<Todo[]>('todos', qk.todoList, () => sdk.todos.list()).data ?? (EMPTY as readonly Todo[]);
  const todoCats = () => store<TodoCategory[]>('todoCats', qk.todoCategories, () => sdk.todos.listCategories()).data ?? (EMPTY as readonly TodoCategory[]);
  const bookmarks = () => store<Bookmark[]>('bookmarks', qk.bookmarkList, () => sdk.bookmarks.list()).data ?? (EMPTY as readonly Bookmark[]);
  const bookmarkCats = () => store<BookmarkCategory[]>('bookmarkCats', qk.bookmarkCategories, () => sdk.bookmarks.listCategories()).data ?? (EMPTY as readonly BookmarkCategory[]);
  const devices = () => store<Device[]>('devices', [...qk.deviceList, false], () => sdk.devices.list({ includeRevoked: false })).data ?? (EMPTY as readonly Device[]);

  const provider: A2uiProvider = {
    getTodo: (id) => watch(sdkProvider.todo(id)).getSnapshot().data ?? undefined,
    getEvent: (id) => watch(sdkProvider.event(id)).getSnapshot().data ?? undefined,
    getBookmark: (id) => watch(sdkProvider.bookmark(id)).getSnapshot().data ?? undefined,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    getTodoCategory: (id) => todoCats().find((c) => c.id === id),
    getBookmarkCategory: (id) => bookmarkCats().find((c) => c.id === id),
    listTodoCategories: todoCats,
    listTodos: (q) => (q.categoryId ? memoFilter(`todos:${q.categoryId}`, todos(), (t) => t.category_id === q.categoryId) : todos()),
    listBookmarks: (q) => {
      const all = bookmarks();
      if (!q.categoryId && !q.unreadOnly) return all;
      return memoFilter(`bm:${q.categoryId ?? ''}:${q.unreadOnly ? 1 : 0}`, all, (b) => (!q.categoryId || b.category_id === q.categoryId) && (!q.unreadOnly || !b.is_read));
    },
    listEvents: (range) =>
      store<CalendarEvent[]>(`events:${range.from}:${range.to}`, qk.events(range.from, range.to), () => sdk.calendar.list(range)).data ??
      (EMPTY as readonly CalendarEvent[]),
    getFileTransfer: (id) => watch(sdkProvider.fileTransfer(id)).getSnapshot().data ?? undefined,
    listDevices: devices,
    getEngineStatus: () => {
      const view = watch(sdkProvider.core() as Handle<unknown>).getSnapshot() as { online: boolean; shared: { availableEngines: readonly string[] } };
      return {
        coreOnline: view.online,
        engines: ENGINES.map((id) => ({ id, available: view.shared.availableEngines.includes(id) })),
      };
    },
    listReminders: (type, id) => watch(sdkProvider.reminders(type, id)).getSnapshot().data ?? (EMPTY as never),

    async setTodoDueAt(todoId, dueAt) {
      await sdk.todos.update(todoId, { due_at: dueAt });
      await qc.invalidateQueries({ queryKey: qk.todos });
      await qc.invalidateQueries({ queryKey: qk.reminders });
    },
    async addReminder(type, id, offsetMin) {
      const targetAt = type === 'todo' ? ((await sdk.todos.get(id))?.due_at ?? null) : ((await sdk.calendar.get(id))?.start_at ?? null);
      if (!targetAt) return;
      await sdk.reminders.add({ type, id, targetAt }, offsetMin);
      await qc.invalidateQueries({ queryKey: qk.reminders });
    },
    async removeReminder(reminderId) {
      await sdk.reminders.remove(reminderId);
      await qc.invalidateQueries({ queryKey: qk.reminders });
    },
  };

  return {
    provider,
    sdkProvider,
    dispose() {
      for (const off of offs.values()) off();
      offs.clear();
      listeners.clear();
    },
  };
}

export type { QueryClient };

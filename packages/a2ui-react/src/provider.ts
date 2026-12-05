import { useEffect, useMemo, useState } from 'react';
import type {
  Bookmark,
  BookmarkCategory,
  CalendarEvent,
  Device,
  FileTransfer,
  Reminder,
  Todo,
  TodoCategory,
} from '@tarry/shared';

/** Engine availability shown by `EngineStatus`. */
export interface EngineStatusData {
  /** Whether the Core PC is online (heartbeat fresher than 90 s). */
  coreOnline: boolean;
  engines: ReadonlyArray<{ id: 'claude-code' | 'codex' | 'ollama'; available: boolean }>;
}

export interface TodoQuery {
  categoryId?: string;
}
export interface BookmarkQuery {
  categoryId?: string;
  unreadOnly?: boolean;
}
export interface EventRangeQuery {
  /** Inclusive ISO start. */
  from: string;
  /** Exclusive ISO end. */
  to: string;
}

/**
 * Live Tarry data used by the Tarry-specific catalog components (TodoCard, EventCard, ...).
 * Agents only send ids; the renderer reads the current rows through this interface, so a card
 * in an old chat message always shows fresh data.
 *
 * Contract:
 * - Every getter is synchronous and must return the SAME object reference while the row is
 *   unchanged (cache it). Return `undefined` when the row does not exist (yet).
 * - `subscribe` is called once per mounted surface; call the listener whenever any row the
 *   provider serves may have changed. Renderers re-read the getters afterwards.
 * - Only the first four members are required. The optional members unlock richer components;
 *   a component whose optional member is missing shows a short fallback instead of failing.
 */
export interface TarryDataProvider {
  getTodo(id: string): Todo | undefined;
  getEvent(id: string): CalendarEvent | undefined;
  getBookmark(id: string): Bookmark | undefined;
  subscribe(listener: () => void): () => void;

  getTodoCategory?(id: string): TodoCategory | undefined;
  getBookmarkCategory?(id: string): BookmarkCategory | undefined;
  listTodoCategories?(): readonly TodoCategory[];
  listTodos?(query: TodoQuery): readonly Todo[];
  listBookmarks?(query: BookmarkQuery): readonly Bookmark[];
  listEvents?(range: EventRangeQuery): readonly CalendarEvent[];
  getFileTransfer?(id: string): FileTransfer | undefined;
  listDevices?(): readonly Device[];
  getEngineStatus?(): EngineStatusData | undefined;
  listReminders?(targetType: 'todo' | 'event', targetId: string): readonly Reminder[];

  /** `TodoCard` due-date editing. Without it the due date is read-only. */
  setTodoDueAt?(todoId: string, dueAt: string | null): void | Promise<void>;
  /** `ReminderEditor`. Without them the editor is read-only. */
  addReminder?(targetType: 'todo' | 'event', targetId: string, offsetMin: number): void | Promise<void>;
  removeReminder?(reminderId: string): void | Promise<void>;
}

/**
 * Re-evaluate `read` whenever the provider notifies. `read` may build new arrays each call:
 * the result is memoised on an internal version counter, not on the returned value.
 */
export function useProviderValue<T>(
  provider: TarryDataProvider | undefined,
  read: (p: TarryDataProvider) => T,
  deps: readonly unknown[],
): T | undefined {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!provider) return undefined;
    return provider.subscribe(() => setVersion((v) => v + 1));
  }, [provider]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (provider ? read(provider) : undefined), [provider, version, ...deps]);
}

/** In-memory provider for tests and the playground. `set()` replaces the data and notifies subscribers. */
export function createMemoryProvider(
  data: Partial<{
    todos: readonly Todo[];
    events: readonly CalendarEvent[];
    bookmarks: readonly Bookmark[];
    files: readonly FileTransfer[];
    devices: readonly Device[];
    categories: readonly TodoCategory[];
    bookmarkCategories: readonly BookmarkCategory[];
    reminders: readonly Reminder[];
    engineStatus: EngineStatusData;
  }>,
): TarryDataProvider & { notify(): void; set(next: typeof data): void } {
  let current = data;
  const listeners = new Set<() => void>();
  const provider: TarryDataProvider & { notify(): void; set(next: typeof data): void } = {
    getTodo: (id) => current.todos?.find((t) => t.id === id),
    getEvent: (id) => current.events?.find((e) => e.id === id),
    getBookmark: (id) => current.bookmarks?.find((b) => b.id === id),
    getTodoCategory: (id) => current.categories?.find((c) => c.id === id),
    getBookmarkCategory: (id) => current.bookmarkCategories?.find((c) => c.id === id),
    listTodoCategories: () => current.categories ?? [],
    listTodos: (q) => (current.todos ?? []).filter((t) => !q.categoryId || t.category_id === q.categoryId),
    listBookmarks: (q) =>
      (current.bookmarks ?? []).filter(
        (b) => (!q.categoryId || b.category_id === q.categoryId) && (!q.unreadOnly || !b.is_read),
      ),
    listEvents: (r) =>
      (current.events ?? []).filter((e) => e.start_at < r.to && e.end_at > r.from),
    getFileTransfer: (id) => current.files?.find((f) => f.id === id),
    listDevices: () => current.devices ?? [],
    getEngineStatus: () => current.engineStatus,
    listReminders: (type, id) =>
      (current.reminders ?? []).filter((r) => r.target_type === type && r.target_id === id),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify() {
      for (const l of [...listeners]) l();
    },
    set(next) {
      current = next;
      for (const l of [...listeners]) l();
    },
  };
  return provider;
}

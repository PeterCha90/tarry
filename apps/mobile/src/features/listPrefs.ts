import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';
import { createStore } from '@/data/store';
import { ALL_TAB as TODO_ALL, type TodoSort } from '@/features/todo/todoLogic';
import { ALL_TAB as BOOKMARK_ALL } from '@/features/bookmark/bookmarkLogic';

/**
 * The list options the user last picked on the Todo and Bookmark tabs, remembered on this device so they come
 * back the same after the app restarts. A saved category may be gone by then: each screen checks the id against
 * its live category list and shows "All" when it no longer exists.
 */
export interface ListPrefs {
  todoCategory: string;
  todoSort: TodoSort;
  todoHideDone: boolean;
  bookmarkCategory: string;
  bookmarkUnreadOnly: boolean;
}

export const LIST_PREFS_KEY = 'tarry.list.prefs';

export const DEFAULT_LIST_PREFS: ListPrefs = {
  todoCategory: TODO_ALL,
  todoSort: 'due',
  todoHideDone: false,
  bookmarkCategory: BOOKMARK_ALL,
  bookmarkUnreadOnly: false,
};

const prefsStore = createStore<ListPrefs>(DEFAULT_LIST_PREFS);

/** Anything missing or of the wrong type falls back to its default, one field at a time. */
export function parseListPrefs(raw: string | null): ListPrefs {
  if (!raw) return DEFAULT_LIST_PREFS;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return DEFAULT_LIST_PREFS;
  }
  if (!v || typeof v !== 'object') return DEFAULT_LIST_PREFS;
  const r = v as Record<string, unknown>;
  const id = (x: unknown, fallback: string) => (typeof x === 'string' && x.length > 0 ? x : fallback);
  const flag = (x: unknown, fallback: boolean) => (typeof x === 'boolean' ? x : fallback);
  return {
    todoCategory: id(r.todoCategory, DEFAULT_LIST_PREFS.todoCategory),
    todoSort: r.todoSort === 'due' || r.todoSort === 'created' || r.todoSort === 'manual' ? r.todoSort : DEFAULT_LIST_PREFS.todoSort,
    todoHideDone: flag(r.todoHideDone, DEFAULT_LIST_PREFS.todoHideDone),
    bookmarkCategory: id(r.bookmarkCategory, DEFAULT_LIST_PREFS.bookmarkCategory),
    bookmarkUnreadOnly: flag(r.bookmarkUnreadOnly, DEFAULT_LIST_PREFS.bookmarkUnreadOnly),
  };
}

/** Load at startup (before the first screen) so a list never flashes its defaults before the saved options. */
export async function bootstrapListPrefs(): Promise<ListPrefs> {
  let prefs = DEFAULT_LIST_PREFS;
  try {
    prefs = parseListPrefs(await SecureStore.getItemAsync(LIST_PREFS_KEY));
  } catch {
    // unreadable storage: fall back to the defaults
  }
  prefsStore.set(prefs);
  return prefs;
}

// Writes run one after another and each saves the newest values, so quick taps cannot land out of order.
let writing: Promise<void> = Promise.resolve();

/** The user changed an option: apply it and remember it on this device. */
export function setListPrefs(patch: Partial<ListPrefs>): Promise<void> {
  prefsStore.set({ ...prefsStore.getSnapshot(), ...patch });
  writing = writing.then(async () => {
    try {
      await SecureStore.setItemAsync(LIST_PREFS_KEY, JSON.stringify(prefsStore.getSnapshot()));
    } catch {
      // not persisted; still applied for this session
    }
  });
  return writing;
}

/** Test helper. */
export function resetListPrefs(prefs: ListPrefs = DEFAULT_LIST_PREFS): void {
  prefsStore.set(prefs);
}

export function useListPrefs(): [ListPrefs, (patch: Partial<ListPrefs>) => Promise<void>] {
  const prefs = useSyncExternalStore(prefsStore.subscribe, prefsStore.getSnapshot, prefsStore.getSnapshot);
  return [prefs, setListPrefs];
}

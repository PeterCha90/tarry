import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { MAX_REMINDERS_PER_ITEM, type CatalogView, type Reminder } from '@tarry/shared';
import { t as tr } from '../i18n';
import { useTarryClient } from './provider';
import type {
  CatalogPort,
  ChatState,
  Store,
  MemoryItem,
  SendInput,
  TarryClient,
} from './ports';

const EMPTY_CHAT: ChatState = { messages: [], streaming: false, queued: 0, loading: false };
const NOOP_STORE: Store<ChatState> = { getSnapshot: () => EMPTY_CHAT, subscribe: () => () => {} };

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function useAuth() {
  const c = useTarryClient();
  const state = useStore(c.auth);
  return { state, ...c.auth };
}

export function useCoreStatus() {
  const c = useTarryClient();
  const status = useStore(c.core);
  return {
    ...status,
    registerThisDevice: c.core.registerThisDevice,
    linkThisDevice: c.core.linkThisDevice,
    setEngines: c.core.setEngines,
    selectEngine: c.core.selectEngine,
    setMemoryEnabled: c.core.setMemoryEnabled,
    createPairingCode: c.core.createPairingCode,
  };
}

export function useDevices() {
  const c = useTarryClient();
  const state = useStore(c.devices);
  return {
    ...state,
    revoke: c.devices.revoke,
    forceReleaseCore: c.devices.forceReleaseCore,
    releaseThisCore: c.devices.releaseThisCore,
    requestReauthCode: c.auth.requestReauthCode,
  };
}

export function useProfile() {
  const c = useTarryClient();
  const profile = useStore(c.profile);
  return {
    profile,
    setAgentName: c.profile.setAgentName,
    setPreset: c.profile.setPreset,
    setDisplayName: c.profile.setDisplayName,
  };
}

export function useConversations() {
  const c = useTarryClient();
  const conversations = useStore(c.chat.conversations);
  // 보관소 (notes-to-self) is pinned: `notes` is it, `chats` are the regular conversations (newest first)
  const notes = useMemo(() => conversations.find((x) => x.kind === 'notes') ?? null, [conversations]);
  const chats = useMemo(() => conversations.filter((x) => x.kind !== 'notes'), [conversations]);
  return {
    conversations,
    notes,
    chats,
    createConversation: c.chat.createConversation,
    ensureConversation: c.chat.ensureConversation,
    deleteConversation: c.chat.deleteConversation,
    deleteBefore: c.chat.deleteBefore,
  };
}

/** Messages + send for one conversation. Pass `null` before a conversation exists. */
export function useChat(conversationId: string | null) {
  const c = useTarryClient();
  const store = useMemo(() => (conversationId ? c.chat.messages(conversationId) : NOOP_STORE), [c, conversationId]);
  const state = useStore(store);
  const send = useCallback(
    (input: SendInput) => {
      if (!conversationId) return Promise.resolve();
      return c.chat.send(conversationId, input);
    },
    [c, conversationId],
  );
  const cancel = useCallback(() => (conversationId ? c.chat.cancel(conversationId) : Promise.resolve()), [c, conversationId]);
  const editMessage = useCallback((id: string, text: string) => c.chat.editMessage(id, text), [c]);
  const deleteMessage = useCallback((id: string) => c.chat.deleteMessage(id), [c]);
  return { ...state, send, cancel, editMessage, deleteMessage };
}

export function useTodos() {
  const c = useTarryClient();
  const state = useStore(c.todos);
  return {
    ...state,
    create: c.todos.create,
    update: c.todos.update,
    setDone: c.todos.setDone,
    remove: c.todos.remove,
    createCategory: c.todos.createCategory,
    renameCategory: c.todos.renameCategory,
    reorderCategories: c.todos.reorderCategories,
    removeCategory: c.todos.removeCategory,
  };
}

const NO_REMINDERS: Reminder[] = [];

/**
 * Reminders for one target (todo/event) plus the global defaults.
 * `setOffsets` replaces the target's reminders (max 5, NOTI-7).
 */
export function useReminders(targetType?: 'todo' | 'event', targetId?: string) {
  const c = useTarryClient();
  const state = useStore(c.reminders);
  const reminders = useMemo(
    () => (targetType && targetId ? state.reminders.filter((r) => r.target_type === targetType && r.target_id === targetId) : NO_REMINDERS),
    [state.reminders, targetType, targetId],
  );
  const setOffsets = useCallback(
    (offsets: number[]) => {
      if (!targetType || !targetId) return Promise.resolve();
      return c.reminders.setForTarget(targetType, targetId, offsets);
    },
    [c, targetType, targetId],
  );
  return {
    reminders,
    all: state.reminders,
    defaults: state.defaults,
    max: MAX_REMINDERS_PER_ITEM,
    setOffsets,
    setForTarget: c.reminders.setForTarget,
    setDefaults: c.reminders.setDefaults,
  };
}

export function useBookmarks() {
  const c = useTarryClient();
  const state = useStore(c.bookmarks);
  return {
    ...state,
    create: c.bookmarks.create,
    setRead: c.bookmarks.setRead,
    move: c.bookmarks.move,
    remove: c.bookmarks.remove,
    createCategory: c.bookmarks.createCategory,
    renameCategory: c.bookmarks.renameCategory,
    mergeCategories: c.bookmarks.mergeCategories,
    removeCategory: c.bookmarks.removeCategory,
  };
}

export function useStorage() {
  const c = useTarryClient();
  const state = useStore(c.storage);
  return {
    ...state,
    createFolder: c.storage.createFolder,
    renameFolder: c.storage.renameFolder,
    deleteFolder: c.storage.deleteFolder,
    upload: c.storage.upload,
    addExisting: c.storage.addExisting,
    moveFile: c.storage.moveFile,
    renameFile: c.storage.renameFile,
    deleteFile: c.storage.deleteFile,
    requestRestore: c.storage.requestRestore,
  };
}

export function useNotepad() {
  const c = useTarryClient();
  const state = useStore(c.notepad);
  return { ...state, create: c.notepad.create, update: c.notepad.update, remove: c.notepad.remove };
}

/** One note, kept fresh when it changes on another device. */
export function useNotepadNote(id: string) {
  const c = useTarryClient();
  const store = useMemo(() => c.notepad.note(id), [c, id]);
  return useStore(store);
}

export function useCalendar() {
  const c = useTarryClient();
  const state = useStore(c.calendar);
  return {
    ...state,
    connectGoogle: c.calendar.connectGoogle,
    setCalendarSelected: c.calendar.setCalendarSelected,
    setCalendarHidden: c.calendar.setCalendarHidden,
    syncNow: c.calendar.syncNow,
    create: c.calendar.create,
    update: c.calendar.update,
    remove: c.calendar.remove,
  };
}

export type MemoryView =
  | { kind: 'offline' }
  | { kind: 'disabled' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready' };

/** Memory list/search/delete, routed through the Core. Read is disabled while Core is offline. */
export function useMemory() {
  const c = useTarryClient();
  const core = useStore(c.core);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [view, setView] = useState<MemoryView>({ kind: 'loading' });
  const seq = useRef(0);

  const readable = core.coreOnline && core.memoryStatus === 'ready';

  const load = useCallback(async () => {
    const mine = ++seq.current;
    if (!core.coreOnline) return setView({ kind: 'offline' });
    if (core.memoryStatus !== 'ready') return setView({ kind: 'disabled' });
    setView({ kind: 'loading' });
    try {
      const q = query.trim();
      const res = q ? await c.memory.search(q) : await c.memory.list();
      if (mine !== seq.current) return;
      setItems(res);
      setView({ kind: 'ready' });
    } catch (e) {
      if (mine !== seq.current) return;
      setView({ kind: 'error', message: e instanceof Error ? e.message : tr('memory.loadFailed') });
    }
  }, [c, core.coreOnline, core.memoryStatus, query]);

  useEffect(() => {
    const t = setTimeout(() => void load(), query ? 200 : 0);
    return () => clearTimeout(t);
  }, [load, query]);

  const remove = useCallback(
    async (id: string) => {
      await c.memory.remove(id);
      setItems((l) => l.filter((m) => m.id !== id));
    },
    [c],
  );

  return { items, view, readable, query, setQuery, remove, reload: load };
}

export function useSubscription() {
  const c = useTarryClient();
  return useStore(c.subscription);
}

export function useSettings() {
  const c = useTarryClient();
  const state = useStore(c.settings);
  return {
    ...state,
    addWorkspaceFolder: c.settings.addWorkspaceFolder,
    removeWorkspaceFolder: c.settings.removeWorkspaceFolder,
    setAutoStart: c.settings.setAutoStart,
    setAllowWrites: c.settings.setAllowWrites,
  };
}

/** Skills and MCP servers of the Core PC. Every change reloads the list so the screen shows what the runtime holds. */
export function useCatalog() {
  const c = useTarryClient();
  const [view, setView] = useState<CatalogView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const reload = useCallback(async () => {
    try {
      const v = await c.catalog.get();
      if (!alive.current) return;
      setView(v);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [c]);
  useEffect(() => {
    void reload();
  }, [reload]);
  const then = useCallback(async (run: () => Promise<void>) => {
    try {
      await run();
    } finally {
      await reload();
    }
  }, [reload]);
  return {
    view,
    loading,
    error,
    reload,
    installSkill: (...a: Parameters<CatalogPort['installSkill']>) => then(() => c.catalog.installSkill(...a)),
    removeSkill: (...a: Parameters<CatalogPort['removeSkill']>) => then(() => c.catalog.removeSkill(...a)),
    addMcp: (...a: Parameters<CatalogPort['addMcp']>) => then(() => c.catalog.addMcp(...a)),
    removeMcp: (...a: Parameters<CatalogPort['removeMcp']>) => then(() => c.catalog.removeMcp(...a)),
    setEnabled: (...a: Parameters<CatalogPort['setEnabled']>) => then(() => c.catalog.setEnabled(...a)),
    importFound: (...a: Parameters<CatalogPort['importFound']>) => then(() => c.catalog.importFound(...a)),
  };
}

export function useMockControls(): TarryClient['mockControls'] {
  return useTarryClient().mockControls;
}

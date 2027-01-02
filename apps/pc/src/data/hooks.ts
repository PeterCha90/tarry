import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { MAX_REMINDERS_PER_ITEM, petView, type CatalogView, type PetAction, type PetView, type ReleaseFlags, type Reminder, type WikiGraph, type WikiNode, type WikiPage } from '@tarry/shared';
import { t as tr } from '../i18n';
import { useTarryClient } from './provider';
import type {
  CatalogPort,
  ChatState,
  GmailStatus,
  UsageSummary,
  Store,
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
    setEngines: c.core.setEngines,
    selectEngine: c.core.selectEngine,
    setMemoryEnabled: c.core.setMemoryEnabled,
    turnOnAi: c.core.turnOnAi,
    turnOffAi: c.core.turnOffAi,
  };
}

export function useDevices() {
  const c = useTarryClient();
  const state = useStore(c.devices);
  return {
    ...state,
    signOutDevice: c.devices.signOutDevice,
    retryRegistration: c.devices.retryRegistration,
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
    reorder: c.todos.reorder,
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
    ensurePersonalFolder: c.storage.ensurePersonalFolder,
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

export type WikiView =
  | { kind: 'offline' }
  | { kind: 'disabled' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready' };

/** How often the graph is re-read while the Core is still organizing sources. */
const WIKI_POLL_MS = 8000;
/** A quiet re-read gives up after this many polls in a row where the number of sources left did not drop. */
const WIKI_STALL_POLLS = 3;

/** The Core answers a wiki job with `memory_off` / `memory_unavailable` when its wiki is off. */
const isWikiOff = (e: unknown) => e instanceof Error && /^memory_(off|unavailable)\b/.test(e.message);

/**
 * The 기억 screen's data: the wiki graph, search and forget, routed through the Core. Read is disabled while the Core
 * is offline or memory is off. While the Core is still organizing, the graph is refreshed quietly.
 */
export function useWiki() {
  const c = useTarryClient();
  const core = useStore(c.core);
  const [graph, setGraph] = useState<WikiGraph | null>(null);
  const [view, setView] = useState<WikiView>({ kind: 'loading' });
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<WikiNode[] | null>(null);
  const seq = useRef(0);
  const searchSeq = useRef(0);

  // the wiki does not need ai-memory: only the device's own memory switch (a job reply can still say it is off)
  const readable = core.coreOnline && core.memoryEnabled;
  const stalled = useRef(0);
  const lastPending = useRef<number | null>(null);
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const on = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  const load = useCallback(
    async (silent = false) => {
      const mine = ++seq.current;
      if (!core.coreOnline) return setView({ kind: 'offline' });
      if (!core.memoryEnabled) return setView({ kind: 'disabled' });
      if (!silent) {
        stalled.current = 0;
        lastPending.current = null;
        setView({ kind: 'loading' });
      }
      try {
        const g = await c.wiki.graph();
        if (mine !== seq.current) return;
        const left = g.stats.pending;
        if (silent) {
          stalled.current = lastPending.current !== null && left >= lastPending.current ? stalled.current + 1 : 0;
        }
        lastPending.current = left;
        setGraph(g);
        setView({ kind: 'ready' });
      } catch (e) {
        if (mine !== seq.current) return;
        if (isWikiOff(e)) return setView({ kind: 'disabled' });
        // a failed quiet refresh keeps the picture that is already on screen
        if (silent) return;
        setView({ kind: 'error', message: e instanceof Error ? e.message : tr('memory.loadFailed') });
      }
    },
    [c, core.coreOnline, core.memoryEnabled],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const organizing = !!graph && (graph.stats.syncing || graph.stats.pending > 0);
  useEffect(() => {
    if (!organizing || view.kind !== 'ready' || !visible) return;
    const id = setInterval(() => {
      // a backlog that is not shrinking (engine missing, backing off) is not worth polling for ever
      if (stalled.current >= WIKI_STALL_POLLS) return clearInterval(id);
      void load(true);
    }, WIKI_POLL_MS);
    return () => clearInterval(id);
  }, [organizing, view.kind, visible, load]);

  useEffect(() => {
    const q = query.trim();
    const mine = ++searchSeq.current;
    if (!q || !readable) {
      setResults(null);
      return;
    }
    const timer = setTimeout(() => {
      c.wiki.search(q).then(
        (r) => mine === searchSeq.current && setResults(r),
        () => mine === searchSeq.current && setResults([]),
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [c, query, readable]);

  const forget = useCallback(
    async (id: string) => {
      await c.wiki.forget(id);
      setGraph((g) => (g ? { ...g, nodes: g.nodes.filter((n) => n.id !== id), edges: g.edges.filter((e) => e.from !== id && e.to !== id) } : g));
      setResults((r) => (r ? r.filter((n) => n.id !== id) : r));
    },
    [c],
  );

  return { graph, view, readable, query, setQuery, results, forget, reload: () => load() };
}

export type WikiPageState = { status: 'idle' } | { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; page: WikiPage };

/** One wiki page, fetched when `id` changes. */
export function useWikiPage(id: string | null): WikiPageState {
  const c = useTarryClient();
  const [state, setState] = useState<WikiPageState>({ status: 'idle' });
  useEffect(() => {
    if (!id) return setState({ status: 'idle' });
    let live = true;
    setState({ status: 'loading' });
    c.wiki.page(id).then(
      (page) => live && setState({ status: 'ready', page }),
      (e) => live && setState({ status: 'error', message: e instanceof Error ? e.message : tr('wiki.pageFailed') }),
    );
    return () => {
      live = false;
    };
  }, [c, id]);
  return state;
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
    setEngineOption: c.settings.setEngineOption,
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

/** How long the screen keeps asking after "connect" (the person is choosing an account in the browser). */
export const GMAIL_POLL_MS = 2_000;
export const GMAIL_WAIT_LIMIT_MS = 5 * 60_000;

/** The model catalog and the notices about models that are gone. */
export function useModels() {
  const c = useTarryClient();
  const state = useStore(c.models);
  return { ...state, refresh: c.models.refresh };
}

/** What the AI engine used. `undefined` while loading, `null` when the runtime cannot say. */
export function useUsage() {
  const c = useTarryClient();
  const [usage, setUsage] = useState<UsageSummary | null | undefined>(undefined);
  const refresh = useCallback(async () => {
    setUsage(await c.usage.summary().catch(() => null));
  }, [c]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { usage, refresh };
}

/**
 * Gmail connection of the Core PC. `status` is `undefined` while loading and `null` when the runtime is not
 * reachable. After `connect()` it asks every 2 s for up to 5 minutes, and stops early on the runtime's own event.
 */
export function useGmail() {
  const c = useTarryClient();
  const [status, setStatus] = useState<GmailStatus | null | undefined>(undefined);
  const [waiting, setWaiting] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const alive = useRef(true);
  const stopPolling = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    if (alive.current) setWaiting(false);
  }, []);
  const refresh = useCallback(async () => {
    const s = await c.gmail.status();
    if (alive.current) setStatus(s);
    return s;
  }, [c]);
  useEffect(() => {
    alive.current = true;
    void refresh();
    const off = c.gmail.subscribe((s) => {
      if (!alive.current) return;
      setStatus(s);
      if (s.connected && !s.needsReconnect) stopPolling();
    });
    return () => {
      alive.current = false;
      off();
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
    };
  }, [c, refresh, stopPolling]);
  const connect = useCallback(async () => {
    if (timer.current) return;
    setTimedOut(false);
    setWaiting(true);
    try {
      await c.gmail.connect();
    } catch (e) {
      stopPolling();
      throw e;
    }
    if (!alive.current) return;
    const until = Date.now() + GMAIL_WAIT_LIMIT_MS;
    timer.current = setInterval(() => {
      void (async () => {
        const s = await c.gmail.status().catch(() => null);
        if (!alive.current || !timer.current) return;
        if (s) setStatus(s);
        if (s?.connected && !s.needsReconnect) stopPolling();
        else if (Date.now() >= until) {
          stopPolling();
          setTimedOut(true);
        }
      })();
    }, GMAIL_POLL_MS);
  }, [c, stopPolling]);
  const cancel = useCallback(() => { stopPolling(); }, [stopPolling]);
  const disconnect = useCallback(async () => {
    await c.gmail.disconnect();
    await refresh();
  }, [c, refresh]);
  return { status, waiting, timedOut, connect, cancel, disconnect, refresh };
}

/**
 * One click for both Google connections: the calendar first, then the Gmail sign-in on the Core PC.
 * They stay two Google pages because the mailbox key must not leave this PC, while the calendar key lives on the server.
 * A calendar failure throws. Gmail is 'skipped' when it is already connected, not set up, or this is not the Core PC.
 */
export async function connectGoogleWithMail(
  cal: { connectGoogle(): Promise<void> },
  gmail: Pick<ReturnType<typeof useGmail>, 'refresh' | 'connect'>,
): Promise<'started' | 'skipped' | 'failed'> {
  await cal.connectGoogle();
  try {
    const s = await gmail.refresh();
    if (!s?.configured || (s.connected && !s.needsReconnect)) return 'skipped';
    await gmail.connect();
    return 'started';
  } catch {
    return 'failed';
  }
}

/** The puppy as it stands now: worked out again every minute. */
export function usePet(): { view: PetView | null; online: boolean; care(action: PetAction): Promise<void> } {
  const c = useTarryClient();
  const { record, online } = useStore(c.pet);
  const [minute, setMinute] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setMinute((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const view = useMemo(() => (record ? petView(record, new Date()) : null), [record, minute]);
  return { view, online, care: c.pet.care };
}

export function useFlags(): ReleaseFlags {
  return useTarryClient().flags;
}

export function useMockControls(): TarryClient['mockControls'] {
  return useTarryClient().mockControls;
}

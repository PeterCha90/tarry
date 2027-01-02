/**
 * In-memory adapter that implements every port so the app runs end to end without a backend.
 * Phase 2 replaces `createTarryClient()` with `@tarry/client`; nothing outside `src/data`
 * should import from this folder.
 */
import { LANGS, defaultAgentName, t as tr } from '../../i18n';
import {
  ALL_FLAGS,
  DEFAULT_REMINDER_OFFSETS_MIN,
  PET_PRESET_ID,
  newPet,
  type PetRecord,
  type ReleaseFlags,
  MAX_REMINDERS_PER_ITEM,
  planReminders,
  type AgentCatalog,
  type AgentProfile,
  type Bookmark,
  type BookmarkCategory,
  type CalendarEvent,
  type CatalogView,
  type Conversation,
  type Device,
  type Engine,
  type McpView,
  type Reminder,
  type StorageFile,
  type StorageFolder,
  type ReminderDefaults,
  type Subscription,
  type Todo,
  type TodoCategory,
} from '@tarry/shared';
import { createPetKeeper, deriveAiEnabled, petVaultKey, type PetSnapshot, NOTEPAD_MAX_CHARS, TarryError, type NotepadNote, type NotepadNoteHead, STORAGE_FILE_NAME_MAX, STORAGE_FOLDER_NAME_MAX, STORAGE_MAX_DEPTH, storageFolderDepth } from '@tarry/client';
import { createPersonalNotes, personalFolderOf } from '../live/personalNotes';
import { createPetVault } from '../petVault';
import { solidPng } from './png';
import { createMockWiki } from './wiki';
import { cleanMemo, withReorder } from '../../screens/todo/todoLogic';
import type {
  AuthState,
  AuthUser,
  BookmarksState,
  CalendarState,
  ChatMessage,
  ChatState,
  SearchHit,
  CoreStatus,
  DevicesState,
  ProfileState,
  RemindersState,
  SettingsState,
  StorageState,
  NotepadState,
  NotepadNoteState,
  TarryClient,
  TodosState,
  GmailStatus,
  ModelsState,
  PetPort,
  PetState,
} from '../ports';
import { createStore } from '../store';
import {
  MOCK_USER_ID,
  THIS_DEVICE_ID,
  seedBookmarkCategories,
  seedBookmarks,
  seedDevices,
  seedCalendars,
  seedEvents,
  seedNotepadNotes,
  seedStorageFiles,
  seedStorageFolders,
  seedTodoCategories,
  seedTodos,
  uid,
} from './seed';

const MOCK_GMAIL = 'tarry.demo@gmail.com';

const SAMPLE_AGENT_CATALOG: AgentCatalog = {
  v: 1,
  commands: [{ name: 'mcp', description: 'List connected MCP servers' }],
  skills: [
    { name: 'pdf', description: 'Read, merge and fill PDF files', enabled: true },
    { name: 'docx', description: 'Write and edit Word documents', enabled: true },
    { name: 'summarize', description: 'Summarize long text or web pages', enabled: true },
    { name: 'legacy-export', description: 'Old export helper', enabled: false },
  ],
  mcp: [],
};

export interface MockOptions {
  /** Account language to start with (`profiles.locale`); `null` = never set. */
  language?: 'ko' | 'en' | null;
  /** Start signed in (default false). */
  signedIn?: boolean;
  /**
   * `none`: no Core, this PC is registered and AI is off; `online`/`offline`: this PC is Core,
   * `elsewhere`: another PC is the Core (this one is an additional PC). Default `none`.
   */
  core?: 'none' | 'online' | 'offline' | 'elsewhere';
  /** Seed demo data (default true). */
  demo?: boolean;
  /** Milliseconds between streamed chunks (default 28; 0 streams instantly). */
  streamDelayMs?: number;
  /** Artificial latency for async calls (default 0). */
  latencyMs?: number;
  now?: () => Date;
  googleConnected?: boolean;
  /** Gmail in the settings: connected with a demo address by default. */
  gmail?: 'connected' | 'disconnected' | 'unconfigured' | 'reconnect' | 'unavailable';
  /** false: the Google connection lacks the calendar-list permission (default true). */
  canListCalendars?: boolean;
  /** Code accepted for email OTP / re-auth (default 123456). */
  otpCode?: string;
  password?: string;
  /** Sources the mock Core still has to read for the wiki (shows the "organizing" indicator). */
  wikiPending?: number;
  /** Release flags (default: everything on). */
  flags?: ReleaseFlags;
  /** Seeds this PC's puppy record with these values. */
  pet?: Partial<PetRecord>;
}

const iso = (d: Date) => d.toISOString();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createMockClient(opts: MockOptions = {}): TarryClient {
  const now = opts.now ?? (() => new Date());
  const latency = opts.latencyMs ?? 0;
  const streamDelay = opts.streamDelayMs ?? 28;
  const OTP = opts.otpCode ?? '123456';
  const demo = opts.demo ?? true;
  const wait = () => (latency > 0 ? sleep(latency) : Promise.resolve());
  const ts = () => iso(now());
  let accountLanguage: 'ko' | 'en' | null = opts.language ?? null;

  // ---- auth ---------------------------------------------------------------------------
  const user: AuthUser = { id: MOCK_USER_ID, email: 'peter@example.com', displayName: tr('mock.userName') };
  const authStore = createStore<AuthState>(opts.signedIn ? { status: 'signedIn', user } : { status: 'signedOut' });
  let passwordOk = opts.password;
  const signIn = (email: string) =>
    authStore.set({ status: 'signedIn', user: { ...user, email, displayName: email.split('@')[0] ?? null } });
  const validEmail = (e: string) => /^\S+@\S+\.\S+$/.test(e);

  // ---- core / devices -----------------------------------------------------------------
  const coreMode = opts.core ?? 'none';
  const seeded = (): Device[] => {
    const all = seedDevices(now(), coreMode !== 'elsewhere');
    // no Core anywhere: the account has its devices (without demo data, only this PC)
    if (coreMode === 'none') return (demo ? all : all.filter((d) => d.id === THIS_DEVICE_ID)).map((d) => ({ ...d, is_core: false }));
    return demo ? all : [];
  };
  const deviceStore = createStore<DevicesState>({
    devices: seeded(),
    thisDeviceId: THIS_DEVICE_ID,
    registration: 'ready',
    loading: false,
  });
  const coreStore = createStore<CoreStatus>({
    aiEnabled: coreMode !== 'none',
    registered: coreMode !== 'none',
    isThisDeviceCore: coreMode !== 'none' && coreMode !== 'elsewhere',
    thisDeviceLinked: true,
    coreOnline: coreMode === 'online' || coreMode === 'elsewhere',
    engine: coreMode === 'none' ? null : 'claude-code',
    availableEngines: coreMode === 'none' ? [] : ['claude-code', 'codex'],
    queueLength: 0,
    memoryStatus: coreMode === 'none' ? 'off' : 'ready',
    memoryEnabled: coreMode !== 'none',
    coreDeviceName: coreMode === 'none' ? null : coreMode === 'elsewhere' ? tr('mock.officePc') : tr('mock.thisPc'),
    lastSeenAt: coreMode === 'none' ? null : ts(),
    agentCatalog: coreMode === 'none' ? null : SAMPLE_AGENT_CATALOG,
  });
  function syncCoreFromDevices() {
    const core = deviceStore.getSnapshot().devices.find((d) => d.is_core && !d.revoked_at);
    coreStore.update((c) => ({
      ...c,
      aiEnabled: deriveAiEnabled(deviceStore.getSnapshot().devices, null),
      registered: !!core,
      isThisDeviceCore: core?.id === deviceStore.getSnapshot().thisDeviceId,
      thisDeviceLinked: deviceStore.getSnapshot().devices.some((d) => d.id === deviceStore.getSnapshot().thisDeviceId),
      coreDeviceName: core?.name ?? null,
      coreOnline: core ? c.coreOnline : false,
      lastSeenAt: core?.last_seen_at ?? null,
    }));
  }
  function switchAiOff() {
    const id = deviceStore.getSnapshot().thisDeviceId;
    deviceStore.update((s) => ({ ...s, devices: s.devices.map((d) => (d.id === id ? { ...d, is_core: false } : d)) }));
    syncCoreFromDevices();
    coreStore.update((c) => ({ ...c, coreOnline: false, engine: null, availableEngines: [], queueLength: 0, memoryStatus: 'off', memoryEnabled: false, agentCatalog: null }));
  }
  function setCoreOnline(online: boolean) {
    coreStore.update((c) => ({ ...c, coreOnline: online && c.registered, lastSeenAt: online ? ts() : c.lastSeenAt }));
    if (online) void drainQueue();
  }

  // ---- profile ------------------------------------------------------------------------
  const profileStore = createStore<ProfileState | null>({
    agent: { user_id: MOCK_USER_ID, name: defaultAgentName(), image_url: null, preset_id: 'dog-01', updated_at: ts() } satisfies AgentProfile,
    email: user.email,
    displayName: user.displayName,
  });

  // ---- todos / reminders --------------------------------------------------------------
  const cats = demo ? seedTodoCategories(now()) : [];
  const todoStore = createStore<TodosState>({
    todos: demo ? seedTodos(now(), cats) : [],
    categories: cats,
    loading: false,
  });
  const reminderStore = createStore<RemindersState>({
    reminders: [],
    defaults: { user_id: MOCK_USER_ID, offsets_min: [...DEFAULT_REMINDER_OFFSETS_MIN], updated_at: ts() } satisfies ReminderDefaults,
  });
  function writeReminders(targetType: 'todo' | 'event', targetId: string, offsets: number[]) {
    const clean = [...new Set(offsets.filter((o) => Number.isInteger(o) && o >= 0))].slice(0, MAX_REMINDERS_PER_ITEM);
    const rows: Reminder[] = clean.map((o) => ({
      id: uid(), user_id: MOCK_USER_ID, target_type: targetType, target_id: targetId, offset_min: o, is_default: false, created_at: ts(),
    }));
    reminderStore.update((s) => ({
      ...s,
      reminders: [...s.reminders.filter((r) => !(r.target_type === targetType && r.target_id === targetId)), ...rows],
    }));
  }
  if (demo) {
    const t = todoStore.getSnapshot().todos;
    if (t[0]) writeReminders('todo', t[0].id, [1440, 120]);
    if (t[2]) writeReminders('todo', t[2].id, [30]);
  }

  // ---- bookmarks ----------------------------------------------------------------------
  const bmCats = demo ? seedBookmarkCategories(now()) : [];
  const bookmarkStore = createStore<BookmarksState>({
    bookmarks: demo ? seedBookmarks(now(), bmCats) : [],
    categories: bmCats,
    loading: false,
  });

  // ---- 저장소 (storage) ---------------------------------------------------------------
  /** Files uploaded in this session, by transfer id: opening one shows what was really uploaded. */
  const uploadedFiles = new Map<string, File>();
  const storageStore = createStore<StorageState>({
    folders: demo ? seedStorageFolders(now()) : [],
    files: demo ? seedStorageFiles(now()) : [],
    fetching: [],
    personalFolderId: null,
    loading: false,
  });
  const byName = (a: StorageFolder, b: StorageFolder) => a.name.localeCompare(b.name);
  const cleanName = (raw: string, max: number, message: string): string => {
    const n = raw.trim();
    if (n.length < 1 || n.length > max) throw new Error(message);
    return n;
  };
  const patchFile = (id: string, patch: Partial<StorageFile>): void => {
    if (!storageStore.getSnapshot().files.some((f) => f.id === id)) throw new Error(tr('mock.storage.notFound'));
    storageStore.update((s) => ({ ...s, files: s.files.map((f) => (f.id === id ? { ...f, ...patch, updated_at: ts() } : f)) }));
  };
  const checkFolderName = (name: string, parentId: string | null, selfId: string | null) => {
    if (storageStore.getSnapshot().folders.some((f) => f.parent_id === parentId && f.id !== selfId && f.name === name)) throw new Error(tr('mock.storage.nameTaken'));
  };
  /** The same module as the live client, over the in-memory rows. */
  const folderNames = LANGS.map((lng) => tr('storage.personalFolder', { lng }));
  let savedFolderId: string | null = null;
  const personalNotes = createPersonalNotes({
    names: {
      get current() {
        return tr('storage.personalFolder');
      },
      all: folderNames,
    },
    saved: { get: () => savedFolderId, set: (id) => void (savedFolderId = id) },
    listFolders: async () => storageStore.getSnapshot().folders,
    createFolder: (name) => storageApi.createFolder(name, null),
    listFiles: async () => storageStore.getSnapshot().files,
    async addFile(input) {
      const t = ts();
      const row: StorageFile = {
        id: uid(), user_id: MOCK_USER_ID, folder_id: input.folderId, transfer_id: input.transferId, origin_transfer_id: input.transferId,
        file_name: input.fileName, mime_type: input.mimeType, size: input.size, created_at: t, updated_at: t,
      };
      storageStore.update((s) => ({ ...s, files: [row, ...s.files] }));
      return row;
    },
    deleteFile: (id) => storageApi.deleteFile(id),
    hasCopy: async (id) => uploadedFiles.has(id),
    removeAttachment: async () => undefined,
  });
  const syncPersonalFolder = () => {
    const s = storageStore.getSnapshot();
    const personalFolderId = personalFolderOf(s.folders, folderNames, savedFolderId)?.id ?? null;
    if (personalFolderId !== s.personalFolderId) storageStore.update((x) => ({ ...x, personalFolderId }));
  };
  storageStore.subscribe(syncPersonalFolder);
  syncPersonalFolder();
  const storageApi: TarryClient['storage'] = {
    ...storageStore,
    async ensurePersonalFolder() {
      const folder = await personalNotes.folder().catch(() => null);
      syncPersonalFolder();
      return folder;
    },
    async createFolder(name, parentId) {
      await wait();
      const clean = cleanName(name, STORAGE_FOLDER_NAME_MAX, tr('mock.storage.nameLength'));
      const { folders } = storageStore.getSnapshot();
      if (storageFolderDepth(folders, parentId) >= STORAGE_MAX_DEPTH) throw new Error(tr('mock.storage.tooDeep'));
      checkFolderName(clean, parentId, null);
      const t = ts();
      const row: StorageFolder = { id: uid(), user_id: MOCK_USER_ID, parent_id: parentId, name: clean, created_at: t, updated_at: t };
      storageStore.update((s) => ({ ...s, folders: [...s.folders, row].sort(byName) }));
      return row;
    },
    async renameFolder(id, name) {
      await wait();
      const clean = cleanName(name, STORAGE_FOLDER_NAME_MAX, tr('mock.storage.nameLength'));
      const cur = storageStore.getSnapshot().folders.find((f) => f.id === id);
      if (!cur) throw new Error(tr('mock.storage.notFound'));
      checkFolderName(clean, cur.parent_id, id);
      storageStore.update((s) => ({ ...s, folders: s.folders.map((f) => (f.id === id ? { ...f, name: clean, updated_at: ts() } : f)).sort(byName) }));
    },
    async deleteFolder(id) {
      await wait();
      const { folders } = storageStore.getSnapshot();
      // the folder and everything below it; files inside move to the top level, as on the server
      const gone = new Set<string>([id]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const f of folders) if (f.parent_id && gone.has(f.parent_id) && !gone.has(f.id)) {
            gone.add(f.id);
            grew = true;
          }
      }
      storageStore.update((s) => ({
        ...s,
        folders: s.folders.filter((f) => !gone.has(f.id)),
        files: s.files.map((f) => (f.folder_id && gone.has(f.folder_id) ? { ...f, folder_id: null, updated_at: ts() } : f)),
      }));
    },
    async upload(file, folderId, onProgress, signal) {
      onProgress?.({ sent: 0, total: file.size });
      await wait();
      if (signal?.aborted) throw new Error('upload cancelled');
      onProgress?.({ sent: file.size, total: file.size });
      const t = ts();
      const transferId = uid();
      const row: StorageFile = {
        id: uid(), user_id: MOCK_USER_ID, folder_id: folderId, transfer_id: transferId, origin_transfer_id: transferId,
        file_name: cleanName(file.name, STORAGE_FILE_NAME_MAX, tr('mock.storage.fileNameLength')),
        mime_type: file.type || null, size: file.size, created_at: t, updated_at: t,
      };
      uploadedFiles.set(row.transfer_id, file);
      storageStore.update((s) => ({ ...s, files: [row, ...s.files] }));
      return row;
    },
    async addExisting(file, folderId) {
      await wait();
      // the real table has a unique constraint on the transfer id
      if (storageStore.getSnapshot().files.some((f) => f.transfer_id === file.transferId)) throw new Error(tr('mock.storage.alreadyStored'));
      const t = ts();
      const row: StorageFile = {
        id: uid(), user_id: MOCK_USER_ID, folder_id: folderId, transfer_id: file.transferId, origin_transfer_id: file.transferId,
        file_name: cleanName(file.name, STORAGE_FILE_NAME_MAX, tr('mock.storage.fileNameLength')),
        mime_type: file.mime, size: file.size, created_at: t, updated_at: t,
      };
      storageStore.update((s) => ({ ...s, files: [row, ...s.files] }));
      return row;
    },
    async moveFile(id, folderId) {
      await wait();
      patchFile(id, { folder_id: folderId });
    },
    async renameFile(id, name) {
      await wait();
      patchFile(id, { file_name: cleanName(name, STORAGE_FILE_NAME_MAX, tr('mock.storage.fileNameLength')) });
    },
    async deleteFile(id) {
      await wait();
      storageStore.update((s) => ({ ...s, files: s.files.filter((f) => f.id !== id) }));
    },
  };

  // ---- 메모장 (notepad) ---------------------------------------------------------------
  const notepadStore = createStore<{ notes: NotepadNote[] }>({ notes: demo ? seedNotepadNotes(now()) : [] });
  const toHead = (n: NotepadNote): NotepadNoteHead => ({ id: n.id, head: n.head, createdAt: n.createdAt, updatedAt: n.updatedAt });
  const notepadView = (): NotepadState => ({ notes: notepadStore.getSnapshot().notes.map(toHead), loading: false });
  // `getSnapshot` must hand back the same object until the notes change
  let notepadSnap: { src: unknown; view: NotepadState } | null = null;
  const writeNote = (id: string, content: string): NotepadNote => {
    const cur = notepadStore.getSnapshot().notes.find((n) => n.id === id);
    if (!cur) throw new TarryError('note_not_found', tr('mock.notepad.notFound'));
    // strictly later than the last write, so a change made in the same millisecond still counts as newer
    const at = new Date(Math.max(Date.now(), Date.parse(cur.updatedAt) + 1)).toISOString();
    const next: NotepadNote = { ...cur, content, head: content.slice(0, 240), updatedAt: at };
    notepadStore.update((s) => ({ notes: [next, ...s.notes.filter((n) => n.id !== id)] }));
    return next;
  };
  const dropNote = (id: string) => notepadStore.update((s) => ({ notes: s.notes.filter((n) => n.id !== id) }));
  const notepadApi: TarryClient['notepad'] = {
    subscribe: notepadStore.subscribe,
    getSnapshot() {
      const src = notepadStore.getSnapshot();
      if (!notepadSnap || notepadSnap.src !== src) notepadSnap = { src, view: notepadView() };
      return notepadSnap.view;
    },
    note(id) {
      let snap: { src: unknown; view: NotepadNoteState } | null = null;
      return {
        subscribe: notepadStore.subscribe,
        getSnapshot() {
          const src = notepadStore.getSnapshot();
          if (!snap || snap.src !== src) {
            const note = src.notes.find((n) => n.id === id) ?? null;
            // keep the same object while this note did not change, so a keystroke elsewhere does not re-render the editor
            snap = snap && snap.view.note === note ? { src, view: snap.view } : { src, view: { note, loading: false } };
          }
          return snap.view;
        },
      };
    },
    async create(content = '') {
      await wait();
      const t = ts();
      const note: NotepadNote = { id: uid(), head: content.slice(0, 240), content, createdAt: t, updatedAt: t };
      notepadStore.update((s) => ({ notes: [note, ...s.notes] }));
      return note;
    },
    async update(id, content) {
      await wait();
      if (content.length > NOTEPAD_MAX_CHARS) throw new TarryError('validation', tr('mock.notepad.tooLong'));
      return writeNote(id, content);
    },
    async remove(id) {
      await wait();
      dropNote(id);
    },
  };

  // ---- calendar -----------------------------------------------------------------------
  const canList = opts.canListCalendars ?? true;
  // `allEvents` also holds the events of hidden calendars; the store only shows selected ones
  let allEvents: CalendarEvent[] = demo ? seedEvents(now()) : [];
  // the own calendar's Google events while its sync is off (the real server pulls them again on turn-on)
  let primaryFromGoogle: CalendarEvent[] = [];
  let calendarList = demo ? seedCalendars(now()) : [];
  // without the calendar-list permission only the primary calendar syncs
  const visibleEvents = () => {
    const off = new Set(calendarList.filter((c) => !c.selected).map((c) => c.calendar_id));
    // the own calendar keeps its Tarry-only events while its sync is off
    return allEvents.filter((e) => (!off.has(e.calendar_id) || (e.calendar_id === 'primary' && e.google_event_id === null)) && (canList || e.calendar_id === 'primary'));
  };
  const visibleCalendars = () => (canList ? calendarList : calendarList.filter((c) => c.is_primary));
  const calendarStore = createStore<CalendarState>({
    events: visibleEvents(),
    googleConnected: opts.googleConnected ?? false,
    googleEmail: opts.googleConnected ? 'peter@gmail.com' : null,
    calendars: opts.googleConnected ? visibleCalendars() : [],
    canListCalendars: canList,
    loading: false,
  });
  const publishCalendar = () => calendarStore.update((s) => ({ ...s, events: visibleEvents(), calendars: s.googleConnected ? visibleCalendars() : [] }));

  // ---- wiki (기억) ----------------------------------------------------------------------
  const requireCore = () => {
    const c = coreStore.getSnapshot();
    if (!c.coreOnline) throw new Error(tr('mock.pcOffline'));
    if (!c.memoryEnabled) throw new Error(tr('mock.memoryOff'));
  };
  const wikiPort = createMockWiki({ demo, now, wait, requireCore, pending: opts.wikiPending });

  // ---- subscription / settings --------------------------------------------------------
  const subscriptionStore = createStore<Subscription | null>({
    user_id: MOCK_USER_ID,
    plan: 'tarry-monthly',
    status: 'trial',
    store: 'web',
    expires_at: iso(new Date(now().getTime() + 12 * 86_400_000)),
    created_at: ts(),
    updated_at: ts(),
  });
  const settingsStore = createStore<SettingsState>({
    workspaceFolders: demo ? ['/Users/peter/projects/tarry'] : [],
    autoStartOnLogin: false,
    allowWrites: true,
    engineOptions: {},
  });

  // ---- skills and MCP (in memory; the live runtime owns the real registry) -------------
  let catalog: CatalogView = {
    builtin: [
      { name: 'todos', description: tr('mock.catalog.todos') },
      { name: 'calendar', description: tr('mock.catalog.calendar') },
      { name: 'bookmarks', description: tr('mock.catalog.bookmarks') },
    ],
    skills: [
      { name: 'meeting-notes', description: tr('mock.catalog.meetingNotes'), enabled: true, source: 'local', origin: '/Users/peter/.tarry/agent/skills/meeting-notes' },
      { name: 'ego-browser', description: tr('mock.catalog.egoBrowser'), enabled: true, source: 'ego', origin: '/Applications/ego lite.app' },
      { name: 'old-skill', description: tr('mock.catalog.oldSkill'), enabled: false, source: 'github', origin: 'https://github.com/acme/old-skill', missing: true },
    ],
    mcp: [
      { name: 'ha', type: 'http', enabled: true, source: 'manual', target: 'http://homeassistant.local:8123/mcp', codex: true },
      { name: 'files', type: 'stdio', enabled: false, source: 'claude-code', target: 'npx -y @acme/files', codex: false },
    ],
    found: {
      skills: [{ name: 'pdf-tools', description: tr('mock.catalog.pdfTools'), path: '/Users/peter/.claude/skills/pdf-tools', from: 'claude-code' }],
      mcp: [{ name: 'github', type: 'http', from: 'claude-code' }],
    },
  };
  // Gmail: a fake connection that connect/disconnect toggle
  const gmailMode = opts.gmail ?? 'connected';
  let gmailState: GmailStatus | null =
    gmailMode === 'unavailable' ? null
    : gmailMode === 'unconfigured' ? { configured: false, connected: false }
    : gmailMode === 'disconnected' ? { configured: true, connected: false }
    : gmailMode === 'reconnect' ? { configured: true, connected: true, email: MOCK_GMAIL, needsReconnect: true }
    : { configured: true, connected: true, email: MOCK_GMAIL };
  const gmailListeners = new Set<(s: GmailStatus) => void>();
  const setGmail = (s: GmailStatus) => { gmailState = s; for (const cb of gmailListeners) cb(s); };
  const catalogWait = () => wait();
  const nameTaken = (name: string) => catalog.skills.some((s) => s.name === name) || catalog.mcp.some((m) => m.name === name);

  // ---- chat ---------------------------------------------------------------------------
  const conversationStore = createStore<Conversation[]>([]);
  const chatStores = new Map<string, ReturnType<typeof createStore<ChatState>>>();
  const chatStore = (id: string) => {
    let s = chatStores.get(id);
    if (!s) {
      s = createStore<ChatState>({ messages: [], streaming: false, queued: 0, loading: false });
      chatStores.set(id, s);
    }
    return s;
  };
  const pendingReplies: { conversationId: string; text: string; engine: Engine | null }[] = [];
  const cancelled = new Set<string>();

  function addConversation(title: string | null): Conversation {
    const c: Conversation = { id: uid(), user_id: MOCK_USER_ID, title, kind: 'chat', created_at: ts(), updated_at: ts() };
    // 보관소 always stays first
    conversationStore.update((l) => {
      const at = l.findIndex((x) => x.kind !== 'notes');
      return at < 0 ? [...l, c] : [...l.slice(0, at), c, ...l.slice(at)];
    });
    return c;
  }
  const notesConversation: Conversation = { id: uid(), user_id: MOCK_USER_ID, title: tr('chat.notes'), kind: 'notes', created_at: ts(), updated_at: ts() };
  conversationStore.set([notesConversation]);
  function baseMessage(conversationId: string, role: 'user' | 'agent', content: string, engine: Engine | null): ChatMessage {
    return {
      id: uid(), user_id: MOCK_USER_ID, conversation_id: conversationId, role, content, engine,
      device_id: THIS_DEVICE_ID, run_id: role === 'agent' ? uid() : null,
      status: role === 'agent' ? 'streaming' : 'complete', surface_ids: [], attachment_transfer_ids: [],
      created_at: ts(), updated_at: ts(), toolCalls: [], attachments: [],
    };
  }
  if (demo) {
    const c2 = addConversation(tr('mock.conv1'));
    const c = addConversation(tr('mock.conv2'));
    const s = chatStore(c.id);
    const m1 = baseMessage(c.id, 'user', tr('mock.msg1'), 'claude-code');
    const m2: ChatMessage = {
      ...baseMessage(c.id, 'agent', tr('mock.reply1'), 'claude-code'),
      status: 'complete',
      surface_ids: ['demo-todo-summary'],
      toolCalls: [{ id: uid(), name: 'list_todos', summary: tr('mock.toolList'), status: 'done' }],
    };
    s.set({ messages: [m1, m2], streaming: false, queued: 0, loading: false });
    chatStore(c2.id).set({ messages: [], streaming: false, queued: 0, loading: false });
  }

  function patchMessage(conversationId: string, id: string, fn: (m: ChatMessage) => ChatMessage) {
    chatStore(conversationId).update((s) => ({ ...s, messages: s.messages.map((m) => (m.id === id ? fn(m) : m)) }));
  }

  function planReply(text: string): { tools: { name: string; summary: string; run: () => void }[]; reply: string; surface?: string } {
    const url = /https?:\/\/\S+/.exec(text)?.[0];
    if (url) {
      return {
        tools: [{ name: 'save_bookmark', summary: tr('mock.toolBookmark'), run: () => void bookmarkApi.create(url) }],
        reply: tr('mock.replyLink'),
      };
    }
    if (/할 ?일|todo|to-?do|task|까지/i.test(text)) {
      const title = text.replace(/(할 ?일|추가해줘|해줘|todo|to-?do|add a)/gi, '').trim() || text;
      return {
        tools: [{ name: 'create_todo', summary: tr('mock.toolTodo', { title: title.slice(0, 20) }), run: () => void todoApi.create({ title, categoryId: null, dueAt: null }) }],
        reply: tr('mock.replyTodo', { title }),
      };
    }
    if (/일정|회의|약속|event|meeting|appointment|schedule/i.test(text)) {
      const start = new Date(now().getTime() + 24 * 3_600_000);
      start.setHours(15, 0, 0, 0);
      return {
        tools: [{
          name: 'create_event',
          summary: tr('mock.toolEvent'),
          run: () => void calendarApi.create({ title: text.slice(0, 24), allDay: false, startAt: iso(start), endAt: iso(new Date(start.getTime() + 3_600_000)) }),
        }],
        reply: tr('mock.replyEvent'),
      };
    }
    if (/요약|정리|summar|organi[sz]e/i.test(text)) {
      return { tools: [], reply: tr('mock.replySummary'), surface: 'demo-summary' };
    }
    return { tools: [], reply: tr('mock.replyDefault', { text: text.slice(0, 40) }) };
  }

  async function runReply(conversationId: string, text: string, engine: Engine | null) {
    const st = chatStore(conversationId);
    const plan = planReply(text);
    const msg: ChatMessage = { ...baseMessage(conversationId, 'agent', '', engine ?? coreStore.getSnapshot().engine) };
    st.update((s) => ({ ...s, messages: [...s.messages, msg], streaming: true }));
    for (const t of plan.tools) {
      const call = { id: uid(), name: t.name, summary: t.summary, status: 'running' as const };
      patchMessage(conversationId, msg.id, (m) => ({ ...m, toolCalls: [...m.toolCalls, call] }));
      if (streamDelay) await sleep(streamDelay * 8);
      t.run();
      patchMessage(conversationId, msg.id, (m) => ({ ...m, toolCalls: m.toolCalls.map((c) => (c.id === call.id ? { ...c, status: 'done' } : c)) }));
    }
    const chunks = plan.reply.match(/.{1,3}/gs) ?? [plan.reply];
    for (const ch of chunks) {
      if (cancelled.has(msg.id) || cancelled.has(conversationId)) break;
      if (streamDelay) await sleep(streamDelay);
      patchMessage(conversationId, msg.id, (m) => ({ ...m, content: m.content + ch }));
    }
    cancelled.delete(conversationId);
    patchMessage(conversationId, msg.id, (m) => ({ ...m, status: 'complete', surface_ids: plan.surface ? [plan.surface] : [], updated_at: ts() }));
    st.update((s) => ({ ...s, streaming: false }));
  }

  async function drainQueue() {
    while (pendingReplies.length && coreStore.getSnapshot().coreOnline) {
      const job = pendingReplies.shift();
      if (!job) break;
      coreStore.update((c) => ({ ...c, queueLength: pendingReplies.length }));
      chatStore(job.conversationId).update((s) => ({ ...s, queued: Math.max(0, s.queued - 1) }));
      await runReply(job.conversationId, job.text, job.engine);
    }
  }

  // ---- ports --------------------------------------------------------------------------
  const todoApi: TarryClient['todos'] = {
    ...todoStore,
    async create(draft) {
      await wait();
      const t = ts();
      const todo: Todo = { id: uid(), user_id: MOCK_USER_ID, category_id: draft.categoryId, title: draft.title.trim(), due_at: draft.dueAt, memo: cleanMemo(draft.memo), done: false, done_at: null, created_at: t, updated_at: t, sort_order: -Date.parse(t) };
      todoStore.update((s) => ({ ...s, todos: [todo, ...s.todos] }));
      let skipped = 0;
      let remainingText: string | null = null;
      if (draft.dueAt) {
        const offsets = draft.reminderOffsets ?? reminderStore.getSnapshot().defaults.offsets_min;
        const plan = planReminders({ targetAt: draft.dueAt, offsetsMin: offsets, now: now(), kind: 'due' });
        skipped = plan.skipped.length;
        remainingText = plan.skipped.length > 0 ? plan.remainingText : null;
        writeReminders('todo', todo.id, plan.schedule.map((p) => p.offset_min));
      }
      return { todo, skippedReminders: skipped, remainingText };
    },
    async update(id, patch) {
      await wait();
      todoStore.update((s) => ({ ...s, todos: s.todos.map((x) => (x.id === id ? { ...x, ...patch, ...(patch.memo !== undefined ? { memo: cleanMemo(patch.memo) } : {}), updated_at: ts() } : x)) }));
    },
    async setDone(id, done) {
      await wait();
      todoStore.update((s) => ({ ...s, todos: s.todos.map((x) => (x.id === id ? { ...x, done, done_at: done ? ts() : null, updated_at: ts() } : x)) }));
    },
    async remove(id) {
      await wait();
      todoStore.update((s) => ({ ...s, todos: s.todos.filter((x) => x.id !== id) }));
      reminderStore.update((s) => ({ ...s, reminders: s.reminders.filter((r) => r.target_id !== id) }));
    },
    async createCategory(name) {
      await wait();
      const c: TodoCategory = { id: uid(), user_id: MOCK_USER_ID, name: name.trim(), sort_order: todoStore.getSnapshot().categories.length, created_at: ts(), updated_at: ts() };
      todoStore.update((s) => ({ ...s, categories: [...s.categories, c] }));
      return c;
    },
    async renameCategory(id, name) {
      todoStore.update((s) => ({ ...s, categories: s.categories.map((c) => (c.id === id ? { ...c, name: name.trim(), updated_at: ts() } : c)) }));
    },
    async reorderCategories(ids) {
      const at = new Map(ids.map((id, i) => [id, i]));
      todoStore.update((s) => ({
        ...s,
        categories: [...s.categories].sort((a, b) => (at.get(a.id) ?? ids.length) - (at.get(b.id) ?? ids.length)).map((c, i) => ({ ...c, sort_order: i })),
      }));
    },
    async reorder(ids) {
      todoStore.update((s) => ({ ...s, todos: withReorder(s.todos, ids) }));
    },
    async removeCategory(id) {
      todoStore.update((s) => ({
        ...s,
        categories: s.categories.filter((c) => c.id !== id),
        todos: s.todos.map((t) => (t.category_id === id ? { ...t, category_id: null } : t)),
      }));
    },
  };

  const bookmarkApi: TarryClient['bookmarks'] = {
    ...bookmarkStore,
    async create(url) {
      await wait();
      let host = url;
      try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* keep raw */ }
      const offline = !coreStore.getSnapshot().coreOnline;
      const t = ts();
      const b: Bookmark = {
        id: uid(), user_id: MOCK_USER_ID, category_id: offline ? null : (bookmarkStore.getSnapshot().categories[2]?.id ?? null),
        url, title: host, description: offline ? tr('mock.bmOffline') : tr('mock.bmFetched'), thumbnail: null, is_read: false, created_at: t, updated_at: t,
      };
      bookmarkStore.update((s) => ({ ...s, bookmarks: [b, ...s.bookmarks] }));
      return b;
    },
    async setRead(id, isRead) {
      bookmarkStore.update((s) => ({ ...s, bookmarks: s.bookmarks.map((b) => (b.id === id ? { ...b, is_read: isRead } : b)) }));
    },
    async move(id, categoryId) {
      bookmarkStore.update((s) => ({ ...s, bookmarks: s.bookmarks.map((b) => (b.id === id ? { ...b, category_id: categoryId } : b)) }));
    },
    async remove(id) {
      bookmarkStore.update((s) => ({ ...s, bookmarks: s.bookmarks.filter((b) => b.id !== id) }));
    },
    async createCategory(name) {
      const c: BookmarkCategory = { id: uid(), user_id: MOCK_USER_ID, name: name.trim(), created_at: ts(), updated_at: ts() };
      bookmarkStore.update((s) => ({ ...s, categories: [...s.categories, c] }));
      return c;
    },
    async renameCategory(id, name) {
      bookmarkStore.update((s) => ({ ...s, categories: s.categories.map((c) => (c.id === id ? { ...c, name: name.trim() } : c)) }));
    },
    async mergeCategories(fromId, intoId) {
      bookmarkStore.update((s) => ({
        ...s,
        categories: s.categories.filter((c) => c.id !== fromId),
        bookmarks: s.bookmarks.map((b) => (b.category_id === fromId ? { ...b, category_id: intoId } : b)),
      }));
    },
    async removeCategory(id) {
      bookmarkStore.update((s) => ({
        ...s,
        categories: s.categories.filter((c) => c.id !== id),
        bookmarks: s.bookmarks.map((b) => (b.category_id === id ? { ...b, category_id: null } : b)),
      }));
    },
  };

  const calendarApi: TarryClient['calendar'] = {
    ...calendarStore,
    async connectGoogle() {
      await wait();
      calendarStore.update((s) => ({ ...s, googleConnected: true, googleEmail: 'peter@gmail.com' }));
      publishCalendar();
    },
    async setCalendarSelected(calendarId, selected) {
      await wait();
      calendarList = calendarList.map((c) => (c.calendar_id === calendarId ? { ...c, selected } : c));
      if (calendarId === 'primary') {
        // off: Google's events leave Tarry, Tarry-only ones stay; on: those get pushed to Google and Google's come back
        if (selected) {
          allEvents = [...primaryFromGoogle, ...allEvents.map((e) => (e.calendar_id === 'primary' && e.google_event_id === null ? { ...e, google_event_id: `g-${e.id}` } : e))];
          primaryFromGoogle = [];
        } else {
          primaryFromGoogle = [...primaryFromGoogle, ...allEvents.filter((e) => e.calendar_id === 'primary' && e.google_event_id !== null)];
          allEvents = allEvents.filter((e) => e.calendar_id !== 'primary' || e.google_event_id === null);
        }
      }
      publishCalendar();
    },
    async setCalendarHidden(calendarId, hidden) {
      calendarList = calendarList.map((c) => (c.calendar_id === calendarId ? { ...c, hidden } : c));
      publishCalendar();
    },
    async syncNow() {
      await wait();
      const t = ts();
      calendarList = calendarList.map((c) => ({ ...c, last_synced_at: t }));
      publishCalendar();
    },
    async create(d) {
      await wait();
      const t = ts();
      const e: CalendarEvent = {
        id: uid(), user_id: MOCK_USER_ID, google_event_id: null, calendar_id: d.calendarId ?? 'primary', title: d.title.trim(), description: d.description ?? null, location: d.location ?? null,
        all_day: d.allDay, start_at: d.startAt, end_at: d.endAt, synced_at: null, created_at: t, updated_at: t,
      };
      allEvents = [...allEvents, e];
      publishCalendar();
      return e;
    },
    async update(id, p) {
      allEvents = allEvents.map((e) => e.id !== id ? e : {
          ...e,
          ...(p.title !== undefined ? { title: p.title } : {}),
          ...(p.description !== undefined ? { description: p.description } : {}),
          ...(p.location !== undefined ? { location: p.location } : {}),
          ...(p.allDay !== undefined ? { all_day: p.allDay } : {}),
          ...(p.startAt !== undefined ? { start_at: p.startAt } : {}),
          ...(p.endAt !== undefined ? { end_at: p.endAt } : {}),
          updated_at: ts(),
        });
      publishCalendar();
    },
    async remove(id) {
      allEvents = allEvents.filter((e) => e.id !== id);
      publishCalendar();
    },
  };

  // ---- the puppy ------------------------------------------------------------------------
  // the mock has no server: the record is this PC's, as with `petSync` off
  const petKeeper = createPetKeeper({ vault: createPetVault(), server: null, now });
  if (opts.pet) {
    const record = { ...newPet(PET_PRESET_ID, now()), ...opts.pet };
    localStorage.setItem(petVaultKey(MOCK_USER_ID), JSON.stringify({ v: 1, record, shared: false }));
  }
  const NO_PET: PetState = { record: null, online: true };
  const petStore = createStore<PetState>(NO_PET);
  const petUser = () => {
    const a = authStore.getSnapshot();
    return a.status === 'signedIn' ? a.user.id : null;
  };
  const showPet = (id: string, { record, online }: PetSnapshot) => {
    if (petUser() === id) petStore.set({ record, online });
  };
  const loadPet = () => {
    const id = petUser();
    if (!id) return petStore.set(NO_PET);
    void petKeeper.load(id).then(
      (s) => showPet(id, s),
      () => void (petUser() === id && petStore.set({ record: null, online: false })),
    );
  };
  const pet: PetPort = {
    getSnapshot: () => (petUser() ? petStore.getSnapshot() : NO_PET),
    // nothing is read, and no record made, until someone looks
    subscribe(listener) {
      const off = petStore.subscribe(listener);
      let user = petUser();
      const offAuth = authStore.subscribe(() => {
        if (petUser() === user) return;
        user = petUser();
        loadPet();
      });
      loadPet();
      return () => {
        off();
        offAuth();
      };
    },
    async care(action) {
      const id = petUser();
      if (id) showPet(id, await petKeeper.care(id, action));
    },
    async forget() {
      const id = petUser();
      if (!id) return;
      await petKeeper.forget(id);
      petStore.set(NO_PET);
    },
  };

  const client: TarryClient = {
    mode: 'mock',
    pet,
    flags: opts.flags ?? ALL_FLAGS,
    auth: {
      ...authStore,
      async signInWithPassword(email, password) {
        await wait();
        if (!validEmail(email)) throw new Error(tr('mock.badEmail'));
        if (passwordOk && password !== passwordOk) throw new Error(tr('mock.badCredentials'));
        if (password.length < 8) throw new Error(tr('mock.badCredentials'));
        passwordOk = password;
        signIn(email);
      },
      async signUp(email, password) {
        await wait();
        if (!validEmail(email)) throw new Error(tr('mock.badEmail'));
        if (password.length < 8) throw new Error(tr('mock.shortPassword'));
        passwordOk = password;
        signIn(email);
        return { needsEmailConfirmation: false };
      },
      async requestOtp(email) {
        await wait();
        if (!validEmail(email)) throw new Error(tr('mock.badEmail'));
      },
      async verifyOtp(email, code) {
        await wait();
        if (code !== OTP) throw new Error(tr('mock.badCode'));
        signIn(email);
      },
      async signInWithProvider(provider) {
        await sleep(latency > 0 ? latency : 300);
        signIn(`${provider}.demo@example.com`);
        return { cancelled: false };
      },
      async signOut() {
        if (coreStore.getSnapshot().isThisDeviceCore) switchAiOff();
        authStore.set({ status: 'signedOut' });
      },
      async reauthenticate(password, code) {
        await wait();
        if (code !== OTP || (passwordOk && password !== passwordOk) || password.length < 8) throw new Error(tr('mock.badPasswordOrCode'));
      },
      async deleteAccount(_opts) {
        await wait();
        const id = petUser();
        authStore.set({ status: 'signedOut' });
        // after the sign-out, so that nothing makes a new record in its place
        if (id) await petKeeper.forget(id);
      },
    },
    core: {
      ...coreStore,
      async turnOnAi() {
        await wait();
        const id = deviceStore.getSnapshot().thisDeviceId;
        deviceStore.update((s) => ({ ...s, devices: s.devices.map((d) => (d.id === id ? { ...d, is_core: true, last_seen_at: ts() } : d)) }));
        syncCoreFromDevices();
        coreStore.update((c) => ({ ...c, coreOnline: true, engine: c.engine ?? 'claude-code', availableEngines: c.availableEngines.length ? c.availableEngines : ['claude-code', 'codex'], memoryStatus: 'ready', memoryEnabled: true, agentCatalog: SAMPLE_AGENT_CATALOG }));
      },
      async turnOffAi() {
        await wait();
        switchAiOff();
      },
      async setEngines({ available, defaultEngine }) {
        coreStore.update((c) => ({ ...c, availableEngines: available, engine: defaultEngine }));
      },
      async selectEngine(engine) {
        coreStore.update((c) => ({ ...c, engine }));
      },
      async setMemoryEnabled(enabled) {
        coreStore.update((c) => ({ ...c, memoryStatus: enabled ? 'ready' : 'off', memoryEnabled: enabled }));
      },
    },
    devices: {
      ...deviceStore,
      async signOutDevice(id) {
        await wait();
        const self = id === deviceStore.getSnapshot().thisDeviceId;
        deviceStore.update((s) => ({ ...s, thisDeviceId: self ? null : s.thisDeviceId, devices: s.devices.filter((d) => d.id !== id) }));
        syncCoreFromDevices();
        if (self) authStore.set({ status: 'signedOut' });
      },
      async retryRegistration() {
        deviceStore.update((s) => ({ ...s, registration: 'ready' }));
      },
    },
    profile: {
      ...profileStore,
      async setAgentName(name) {
        profileStore.update((p) => p && { ...p, agent: { ...p.agent, name: name.trim() || defaultAgentName(), updated_at: ts() } });
      },
      async setPreset(presetId) {
        profileStore.update((p) => p && { ...p, agent: { ...p.agent, preset_id: presetId, image_url: null, updated_at: ts() } });
      },
      async setDisplayName(name) {
        profileStore.update((p) => p && { ...p, displayName: name.trim() || null });
      },
    },
    chat: {
      conversations: conversationStore,
      messages: (id) => chatStore(id),
      async createConversation(title) {
        const c = addConversation(title ?? null);
        chatStore(c.id);
        return c;
      },
      async ensureConversation(preferId) {
        const list = conversationStore.getSnapshot();
        const found = (preferId ? list.find((c) => c.id === preferId) : undefined) ?? list.find((c) => c.kind !== 'notes');
        if (found) return found;
        const c = addConversation(null);
        chatStore(c.id);
        return c;
      },
      async deleteConversation(id) {
        if (conversationStore.getSnapshot().find((c) => c.id === id)?.kind === 'notes') throw new Error(tr('live.notesNoDelete'));
        conversationStore.update((l) => l.filter((c) => c.id !== id));
        chatStores.delete(id);
      },
      async deleteBefore(before) {
        let n = 0;
        for (const [, st] of chatStores) {
          const keep = st.getSnapshot().messages.filter((m) => Date.parse(m.created_at) >= before.getTime());
          n += st.getSnapshot().messages.length - keep.length;
          st.update((s) => ({ ...s, messages: keep }));
        }
        return n;
      },
      async send(conversationId, input) {
        const text = input.text.trim();
        if (!text && !(input.attachments?.length) && !(input.uploaded?.length)) return;
        (input.attachments ?? []).forEach((f, index) => {
          input.onUploadProgress?.({ index, sent: 0, total: f.size });
          input.onUploadProgress?.({ index, sent: f.size, total: f.size });
        });
        const st = chatStore(conversationId);
        const um = baseMessage(conversationId, 'user', text, input.engine);
        if (input.replyToId) { um.reply_to_id = input.replyToId; um.replyToId = input.replyToId; }
        const expiresAt = new Date(Date.now() + 48 * 3600_000).toISOString();
        um.attachments = [
          ...(input.uploaded ?? []).map((a) => ({ ...a, expiresAt })),
          ...(input.attachments ?? []).map((f) => ({ id: uid(), name: f.name, size: f.size, mime: f.type || null, expiresAt })),
        ];
        const first = st.getSnapshot().messages.length === 0;
        st.update((s) => ({ ...s, messages: [...s.messages, um] }));
        // 보관소: only store the note, the agent never answers
        if (conversationStore.getSnapshot().find((c) => c.id === conversationId)?.kind === 'notes') {
          (input.attachments ?? []).forEach((f, i) => uploadedFiles.set(um.attachments[(input.uploaded?.length ?? 0) + i]!.id, f));
          await personalNotes.fileAttachments(um.attachments);
          return;
        }
        if (first) conversationStore.update((l) => l.map((c) => (c.id === conversationId && !c.title ? { ...c, title: text.slice(0, 24) || tr('chat.newConversation') } : c)));
        if (!coreStore.getSnapshot().coreOnline) {
          pendingReplies.push({ conversationId, text, engine: input.engine });
          coreStore.update((c) => ({ ...c, queueLength: pendingReplies.length }));
          st.update((s) => ({ ...s, queued: s.queued + 1 }));
          return;
        }
        void runReply(conversationId, text, input.engine);
      },
      async uploadAttachment(_conversationId, file, onProgress, signal) {
        onProgress?.(0, file.size);
        await wait();
        if (signal?.aborted) throw new Error('upload cancelled');
        onProgress?.(file.size, file.size);
        const a = { id: uid(), name: file.name, size: file.size, mime: file.type || null };
        uploadedFiles.set(a.id, file);
        return a;
      },
      async discardAttachment(a) {
        uploadedFiles.delete(a.id);
      },
      async fetchAttachment(a) {
        const kept = uploadedFiles.get(a.id);
        if (kept) return { bytes: new Uint8Array(await kept.arrayBuffer()), name: a.name };
        // a real (tiny) picture for image names, so the browser preview shows thumbnails
        if (/\.(png|jpe?g|gif|webp)$/i.test(a.name)) {
          let h = 0;
          for (const ch of a.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
          return { bytes: solidPng(48, 36, [90 + (h % 120), 90 + ((h >> 8) % 120), 90 + ((h >> 16) % 120)]), name: a.name };
        }
        return { bytes: new TextEncoder().encode(`mock file ${a.name}`), name: a.name };
      },
      async deleteAttachment(messageId, a) {
        for (const [, st] of chatStores) {
          st.update((s) => ({
            ...s,
            messages: s.messages.flatMap((m) => {
              if (m.id !== messageId) return [m];
              const attachments = m.attachments.filter((x) => x.id !== a.id);
              if (attachments.length === 0 && !m.content) return [];
              return [{ ...m, attachments, attachment_transfer_ids: attachments.map((x) => x.id) }];
            }),
          }));
        }
      },
      async hideAttachment(messageId, a) {
        if (!storageStore.getSnapshot().files.some((f) => f.transfer_id === a.id)) {
          const t = ts();
          const row: StorageFile = { id: uid(), user_id: MOCK_USER_ID, folder_id: null, transfer_id: a.id, origin_transfer_id: a.id, file_name: a.name, mime_type: a.mime, size: a.size, created_at: t, updated_at: t };
          storageStore.update((s) => ({ ...s, files: [row, ...s.files] }));
        }
        for (const [, st] of chatStores) {
          st.update((s) => ({
            ...s,
            messages: s.messages.flatMap((m) => {
              if (m.id !== messageId) return [m];
              const attachments = m.attachments.filter((x) => x.id !== a.id);
              if (attachments.length === 0 && !m.content) return [];
              return [{ ...m, attachments, attachment_transfer_ids: attachments.map((x) => x.id) }];
            }),
          }));
        }
      },
      async search(keyword) {
        const word = keyword.trim().toLowerCase();
        if (!word) return [];
        const hits: SearchHit[] = [];
        for (const [conversationId, st] of chatStores) {
          for (const m of st.getSnapshot().messages) {
            if (m.content.toLowerCase().includes(word)) hits.push({ messageId: m.id, conversationId, role: m.role, text: m.content, createdAt: m.created_at });
          }
        }
        return hits.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 50);
      },
      async revealMessage() {
        // the mock keeps every message loaded
      },
      async editMessage(id, text) {
        const next = text.trim();
        if (!next) throw new Error(tr('mock.needContent'));
        for (const [, st] of chatStores) {
          if (st.getSnapshot().messages.some((m) => m.id === id && m.role === 'user')) {
            st.update((s) => ({ ...s, messages: s.messages.map((m) => (m.id === id ? { ...m, content: next, edited_at: ts(), updated_at: ts() } : m)) }));
          }
        }
      },
      async deleteMessage(id) {
        for (const [, st] of chatStores) {
          if (st.getSnapshot().messages.some((m) => m.id === id && m.role === 'user')) {
            st.update((s) => ({ ...s, messages: s.messages.filter((m) => m.id !== id) }));
          }
        }
      },
      async cancel(conversationId) {
        cancelled.add(conversationId);
      },
    },
    todos: todoApi,
    reminders: {
      ...reminderStore,
      async setForTarget(type, id, offsets) {
        if (offsets.length > MAX_REMINDERS_PER_ITEM) throw new Error(tr('reminders.max', { max: MAX_REMINDERS_PER_ITEM }));
        writeReminders(type, id, offsets);
      },
      async setDefaults(offsets) {
        reminderStore.update((s) => ({ ...s, defaults: { ...s.defaults, offsets_min: offsets.slice(0, MAX_REMINDERS_PER_ITEM), updated_at: ts() } }));
      },
    },
    bookmarks: bookmarkApi,
    storage: storageApi,
    notepad: notepadApi,
    calendar: calendarApi,
    wiki: wikiPort,
    subscription: subscriptionStore,
    language: {
      async get() {
        return accountLanguage;
      },
      async set(lang) {
        accountLanguage = lang;
      },
    },
    settings: {
      ...settingsStore,
      async addWorkspaceFolder(path) {
        const p = path.trim();
        if (!p) return;
        settingsStore.update((s) => (s.workspaceFolders.includes(p) ? s : { ...s, workspaceFolders: [...s.workspaceFolders, p] }));
      },
      async removeWorkspaceFolder(path) {
        settingsStore.update((s) => ({ ...s, workspaceFolders: s.workspaceFolders.filter((f) => f !== path) }));
      },
      async setAutoStart(v) {
        settingsStore.update((s) => ({ ...s, autoStartOnLogin: v }));
      },
      async setAllowWrites(v) {
        settingsStore.update((s) => ({ ...s, allowWrites: v }));
      },
      async setEngineOption(engine, patch) {
        settingsStore.update((s) => {
          const next = { ...(s.engineOptions[engine] ?? {}) };
          for (const key of ['model', 'wikiModel', 'lightModel', 'thinking'] as const) {
            const v = patch[key];
            if (v === undefined) continue;
            if (v === null || v.trim() === '') delete next[key];
            else next[key] = v.trim();
          }
          return { ...s, engineOptions: { ...s.engineOptions, [engine]: next } };
        });
      },
    },
    models: {
      ...createStore<ModelsState>({
        catalog: {
          'claude-code': { fetchedAt: ts(), models: [{ id: 'default', name: 'Default (recommended)', resolved: 'claude-opus-5-5' }, { id: 'opus', name: 'Opus', resolved: 'claude-opus-5-5' }, { id: 'sonnet', name: 'Sonnet', resolved: 'claude-sonnet-5-5' }, { id: 'haiku', name: 'Haiku', resolved: 'claude-haiku-5-5' }] },
          codex: { fetchedAt: ts(), models: [{ id: 'gpt-5.5', name: 'GPT-5.5' }, { id: 'gpt-5.5-mini', name: 'GPT-5.5 Mini' }] },
        },
        unavailable: [],
      }),
      refresh: async () => undefined,
    },
    usage: {
      summary: async () => ({
        today: { costUsd: 0.42, runs: 9, tokens: 310_000 },
        last7: { costUsd: 6.8, runs: 120, tokens: 5_400_000 },
        last30: { costUsd: 21.35, runs: 410, tokens: 17_900_000 },
        byKind: [
          { kind: 'chat', costUsd: 13.9, runs: 64, tokens: 11_200_000 },
          { kind: 'wiki', costUsd: 5.3, runs: 240, tokens: 4_800_000 },
          { kind: 'summary', costUsd: 2.0, runs: 96, tokens: 1_800_000 },
          { kind: 'title', costUsd: 0.15, runs: 10, tokens: 100_000 },
        ],
        unpricedRuns: 0,
      }),
    },
    gmail: {
      async status() {
        await wait();
        return gmailState ? { ...gmailState } : null;
      },
      async connect() {
        await wait();
        setGmail({ configured: true, connected: true, email: MOCK_GMAIL });
      },
      async disconnect() {
        await wait();
        setGmail({ configured: true, connected: false });
      },
      subscribe(cb) {
        gmailListeners.add(cb);
        return () => { gmailListeners.delete(cb); };
      },
    },
    catalog: {
      async get() {
        await catalogWait();
        return structuredClone(catalog);
      },
      async installSkill(source, replace) {
        await catalogWait();
        const src = source.trim();
        const name = (src.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '-');
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) throw new Error(tr('mock.catalog.badSource'));
        if (nameTaken(name) && !replace) throw new Error(tr('mock.catalog.nameTaken', { name }));
        catalog = {
          ...catalog,
          skills: [...catalog.skills.filter((s) => s.name !== name), { name, description: '', enabled: true, source: /^https?:/.test(src) ? 'github' : 'local', origin: src }],
        };
      },
      async removeSkill(name) {
        await catalogWait();
        catalog = { ...catalog, skills: catalog.skills.filter((s) => s.name !== name) };
      },
      async addMcp(name, server, replace) {
        await catalogWait();
        if (nameTaken(name) && !replace) throw new Error(tr('mock.catalog.nameTaken', { name }));
        // env and headers stay out of the view, as in the runtime
        const view: McpView = { name, type: server.type, enabled: true, source: 'manual', target: server.type === 'stdio' ? [server.command, ...(server.args ?? [])].join(' ') : server.url, codex: true };
        catalog = { ...catalog, mcp: [...catalog.mcp.filter((m) => m.name !== name), view] };
      },
      async removeMcp(name) {
        await catalogWait();
        catalog = { ...catalog, mcp: catalog.mcp.filter((m) => m.name !== name) };
      },
      async setEnabled(kind, name, enabled) {
        await catalogWait();
        catalog = kind === 'skill'
          ? { ...catalog, skills: catalog.skills.map((s) => (s.name === name ? { ...s, enabled } : s)) }
          : { ...catalog, mcp: catalog.mcp.map((m) => (m.name === name ? { ...m, enabled } : m)) };
      },
      async importFound(kind, name) {
        await catalogWait();
        if (kind === 'skill') {
          const f = catalog.found.skills.find((x) => x.name === name);
          if (!f) throw new Error(tr('mock.catalog.notFound', { name }));
          catalog = {
            ...catalog,
            skills: [...catalog.skills, { name, description: f.description, enabled: true, source: 'claude-code', origin: f.path }],
            found: { ...catalog.found, skills: catalog.found.skills.filter((x) => x.name !== name) },
          };
        } else {
          const f = catalog.found.mcp.find((x) => x.name === name);
          if (!f) throw new Error(tr('mock.catalog.notFound', { name }));
          catalog = {
            ...catalog,
            mcp: [...catalog.mcp, { name, type: f.type, enabled: true, source: 'claude-code', target: 'https://github.example/mcp', codex: true }],
            found: { ...catalog.found, mcp: catalog.found.mcp.filter((x) => x.name !== name) },
          };
        }
      },
    },
    mockControls: {
      setCoreOnline,
      editNotepadElsewhere: (id, content) => void writeNote(id, content),
      deleteNotepadElsewhere: dropNote,
      setGoogleConnected: (v) => { calendarStore.update((s) => ({ ...s, googleConnected: v, googleEmail: v ? 'peter@gmail.com' : null })); publishCalendar(); },
    },
    dispose() {
    },
  };

  return client;
}

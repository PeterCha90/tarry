/**
 * Data-layer seam (phase 1). The screens only know these interfaces and the hooks in
 * `./hooks.ts`. Phase 2 swaps `createTarryClient()` for the real `@tarry/client` (Supabase +
 * Realtime + signed agent jobs); names are kept 1:1 with that package's brief:
 *
 *   createTarryClient, TarryDataProvider,
 *   useTodos, useChat(conversationId), useCoreStatus, useDevices, useBookmarks, useStorage,
 *   useCalendar, useWiki, useProfile, useReminders, useSubscription
 *
 * Every port exposes an external store (`subscribe` + `getSnapshot`) read through
 * `useSyncExternalStore`, plus async mutations. Row types are the `@tarry/shared` entities.
 */
import type { SurfaceStore } from '@tarry/a2ui';
import type { NotepadNote, NotepadNoteHead, StorageUsage } from '@tarry/client';
import type {
  AgentCatalog,
  AgentProfile,
  CatalogView,
  McpServerSpec,
  Bookmark,
  BookmarkCategory,
  StorageFile,
  StorageFolder,
  CalendarEvent,
  GoogleCalendar,
  Conversation,
  Device,
  Engine,
  MemoryStatus,
  Message,
  ModelCatalogData,
  ModelUnavailableNotice,
  Reminder,
  ReminderDefaults,
  Subscription,
  Todo,
  TodoCategory,
  WikiGraph,
  WikiNode,
  WikiPage,
} from '@tarry/shared';

// ---- store primitive --------------------------------------------------------------------

export interface Store<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

// ---- auth -------------------------------------------------------------------------------

export interface AuthUser {
  id: string;
  email: string;
  displayName: string | null;
}

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; user: AuthUser };

export interface AuthPort extends Store<AuthState> {
  signInWithPassword(email: string, password: string): Promise<void>;
  signUp(email: string, password: string): Promise<{ needsEmailConfirmation: boolean }>;
  /** Sends a 6-digit email code (sign-in by OTP). */
  requestOtp(email: string): Promise<void>;
  verifyOtp(email: string, code: string): Promise<void>;
  /**
   * Google / Apple sign-in through the system browser. Resolves `{ cancelled: true }` when the person backed out
   * (refused at the provider, or started another attempt): show nothing. `{ cancelled: false }` once signed in.
   * Rejects with a localized message on a real failure.
   */
  signInWithProvider(provider: 'google' | 'apple'): Promise<{ cancelled: boolean }>;
  signOut(): Promise<void>;
  /** Re-auth for force release (PRD 4.2): verifies the password and mails a code. */
  requestReauthCode(password: string): Promise<void>;
  reauthenticate(password: string, code: string): Promise<void>;
  /** PRD 7.1: removes all data, files and memory backups. */
  deleteAccount(opts?: { deleteLocalMemory: boolean }): Promise<void>;
}

// ---- core / devices ---------------------------------------------------------------------

export interface CoreStatus {
  /** The device list has not loaded yet (`registered` is not known). */
  loading?: boolean;
  /** The account has AI on (an active Core). null: not known yet. */
  aiEnabled: boolean | null;
  /** An active (non-revoked) Core Device exists for this account. */
  registered: boolean;
  /** This PC is the Core Device. */
  isThisDeviceCore: boolean;
  /** This PC is one of the account's active devices (the Core, or an extra PC linked with a pairing code). */
  thisDeviceLinked: boolean;
  /** Derived from devices.last_seen_at (<= 90 s) or the local runtime. */
  coreOnline: boolean;
  engine: Engine | null;
  availableEngines: Engine[];
  queueLength: number;
  memoryStatus: MemoryStatus;
  /** The Core device's own memory switch (`memory_enabled`). The wiki needs only this, not ai-memory being ready. */
  memoryEnabled: boolean;
  coreDeviceName: string | null;
  lastSeenAt: string | null;
  /** Secret-free skills/MCP summary the core PC publishes on its device row; null when absent or unreadable. */
  agentCatalog: AgentCatalog | null;
}

export interface PairingCode {
  code: string; // 6 digits
  expiresAt: string; // ISO, now + 5 min
  /** Payload encoded in the QR: `tarry://pair?code=...`. */
  qrPayload: string;
}

export interface CorePort extends Store<CoreStatus> {
  /** Onboarding step 2: register this PC as the account's Core Device (PRD 4.2, MEM-1 later). */
  registerThisDevice(input: { name: string }): Promise<void>;
  /**
   * A second PC of an account that already has a Core: link it as an extra device with a pairing code made on the
   * Core PC, the way a phone is linked. Tarry keeps running on the Core only.
   */
  linkThisDevice(input: { code: string; name: string }): Promise<void>;
  /** Onboarding step 3: engines detected on this PC and the default pick. */
  setEngines(input: { available: Engine[]; defaultEngine: Engine | null }): Promise<void>;
  selectEngine(engine: Engine): Promise<void>;
  setMemoryEnabled(enabled: boolean): Promise<void>;
  createPairingCode(): Promise<PairingCode>;
  /** Makes this PC the Core and starts the sidecar. Rejects when the server refuses. */
  turnOnAi(): Promise<void>;
  /** Stops the sidecar and gives up the Core. Keys, chats and memory stay. */
  turnOffAi(): Promise<void>;
}

/** Whether this PC has its device row: `limit` = the account is full, `failed` = could not ask. */
export type DeviceRegistration = 'pending' | 'ready' | 'limit' | 'failed';

export interface DevicesState {
  registration: DeviceRegistration;
  devices: Device[];
  thisDeviceId: string | null;
  loading: boolean;
}

export interface ReauthProof {
  password: string;
  code: string;
}

export interface DevicesPort extends Store<DevicesState> {
  /** Revoke a non-Core device. */
  revoke(deviceId: string): Promise<void>;
  /** PRD 4.2 / 8.5: release a Core that cannot be released from itself. Needs re-auth. */
  forceReleaseCore(proof: ReauthProof): Promise<void>;
  /** Normal Core transfer: release this device (it was Core). */
  releaseThisCore(opts?: { deleteMemory: boolean }): Promise<void>;
  /** Removes a device and ends its login; for this PC it signs out here too. */
  signOutDevice(id: string): Promise<void>;
  retryRegistration(): Promise<void>;
}

// ---- profile ----------------------------------------------------------------------------

export interface ProfileState {
  agent: AgentProfile;
  email: string | null;
  displayName: string | null;
}

export interface ProfilePort extends Store<ProfileState | null> {
  setAgentName(name: string): Promise<void>;
  setPreset(presetId: string): Promise<void>;
  setDisplayName(name: string): Promise<void>;
}

// ---- chat -------------------------------------------------------------------------------

export interface ToolCallSummary {
  id: string;
  name: string;
  /** Korean one-liner, e.g. "할 일 '보고서 쓰기' 추가". */
  summary: string;
  status: 'running' | 'done' | 'error';
}

export interface AttachmentRef {
  id: string;
  name: string;
  size: number;
  mime: string | null;
  /** When the relay deletes the file (ISO). Unknown for attachments that were never looked up. */
  expiresAt?: string | null;
}

export interface ChatMessage extends Message {
  toolCalls: ToolCallSummary[];
  attachments: AttachmentRef[];
  /** A2UI surfaces of this message (live or persisted); the renderer reads `surface_ids` from it. */
  surfaces?: SurfaceStore | null;
  /** User messages: the job that answers it failed (text from the runtime). */
  error?: string | null;
  /** User messages: state of the answering job (queued = waiting for the Core). */
  delivery?: 'queued' | 'running' | 'done' | 'failed' | null;
  /** User messages: the (agent) message this one comments on; undefined or null when it is a normal message. */
  replyToId?: string | null;
}

/** One message found by keyword search (a user's own or the agent's), in any conversation or 보관소. */
export interface SearchHit {
  messageId: string;
  conversationId: string;
  role: 'user' | 'agent';
  text: string;
  createdAt: string;
}

export interface ChatState {
  messages: ChatMessage[];
  /** An agent message is currently streaming. */
  streaming: boolean;
  /** Messages waiting for the Core to come back online. */
  queued: number;
  loading: boolean;
}

/** Upload progress of one attachment (`index` into `SendInput.attachments`). */
export interface UploadProgress {
  index: number;
  sent: number;
  total: number;
}

export interface SendInput {
  text: string;
  engine: Engine | null;
  attachments?: File[];
  /** Files already uploaded with `uploadAttachment`: sent as they are, nothing is uploaded again. */
  uploaded?: AttachmentRef[];
  /** The agent message this one comments on. */
  replyToId?: string;
  /** The 메모장 note open next to the small chat, so the agent knows what "this note" is. */
  openNoteId?: string;
  /** Called while attachments upload (the sent bytes of the encrypted blob, so slightly above the file size). */
  onUploadProgress?: (p: UploadProgress) => void;
}

export interface ChatPort {
  conversations: Store<Conversation[]>;
  messages(conversationId: string): Store<ChatState>;
  createConversation(title?: string): Promise<Conversation>;
  /**
   * The conversation to open: `preferId` when it exists, else the newest *chat* conversation (never 보관소), else a new one.
   * Asks the server instead of trusting the list store, which is still empty right after login.
   */
  ensureConversation(preferId?: string): Promise<Conversation>;
  deleteConversation(id: string): Promise<void>;
  /** CHAT-8: delete messages older than `before` across all conversations. */
  deleteBefore(before: Date): Promise<number>;
  send(conversationId: string, input: SendInput): Promise<void>;
  /**
   * Uploads one file ahead of its message: the composer starts this the moment a file is attached, so sending
   * does not wait for it. The result goes into `SendInput.uploaded`.
   */
  uploadAttachment(conversationId: string, file: File, onProgress?: (sent: number, total: number) => void, signal?: AbortSignal): Promise<AttachmentRef>;
  /** Takes back an uploaded file that was never sent (removed from the composer). Best effort, never rejects. */
  discardAttachment(a: AttachmentRef): Promise<void>;
  cancel(conversationId: string): Promise<void>;
  /** Edit the text of one of the user's own messages (the agent's earlier answer stays). Rejects when it fails. */
  editMessage(id: string, text: string): Promise<void>;
  /**
   * 보관소: deletes one of the user's own notes. Files that also sit in 저장소 stay there; the relay copy of any other
   * file is deleted too. Rejects when the note cannot be deleted (it is back in the list then).
   */
  deleteMessage(id: string): Promise<void>;
  /** Downloads one attachment (also one the user uploaded). Rejects with a readable message when it expired. */
  fetchAttachment(a: AttachmentRef): Promise<{ bytes: Uint8Array; name: string }>;
  /** 보관소: deletes one file (from the relay and from the note). A note left with no text and no files goes away. */
  deleteAttachment(messageId: string, a: AttachmentRef): Promise<void>;
  /**
   * 보관소: takes one file out of its note but keeps it in 저장소 (filed at the top level when it has no entry yet).
   * Nothing is deleted from the relay. A note left with no text and no files goes away.
   */
  hideAttachment(messageId: string, a: AttachmentRef): Promise<void>;
  /** Keyword search over every conversation and 보관소 (case-insensitive), newest first. A blank keyword gives `[]`. Rejects when the search fails. */
  search(keyword: string): Promise<SearchHit[]>;
  /**
   * Makes sure the message sent at `createdAt` is loaded in that conversation's message list: when the list starts
   * later, it reloads from that moment. Resolves once the data is there.
   */
  revealMessage(conversationId: string, createdAt: string): Promise<void>;
}

// ---- todos / reminders ------------------------------------------------------------------

export interface TodoDraft {
  title: string;
  categoryId: string | null;
  dueAt: string | null;
  /** Optional free-text memo; trimmed, blank is stored as null. */
  memo?: string | null;
  /** Reminder offsets (minutes before due). Omit to use the user's defaults. */
  reminderOffsets?: number[];
}

export interface TodosState {
  todos: Todo[];
  categories: TodoCategory[];
  loading: boolean;
}

export interface TodosPort extends Store<TodosState> {
  create(draft: TodoDraft): Promise<{ todo: Todo; skippedReminders: number; remainingText: string | null }>;
  update(id: string, patch: Partial<Pick<Todo, 'title' | 'category_id' | 'due_at' | 'memo'>>): Promise<void>;
  setDone(id: string, done: boolean): Promise<void>;
  remove(id: string): Promise<void>;
  createCategory(name: string): Promise<TodoCategory>;
  renameCategory(id: string, name: string): Promise<void>;
  /** The new order of the categories: every category id, first to last. */
  reorderCategories(ids: string[]): Promise<void>;
  removeCategory(id: string): Promise<void>;
  /** Tasks as they now appear, first to last. They swap among the places they already held; others keep theirs. */
  reorder(ids: string[]): Promise<void>;
}

export interface RemindersState {
  reminders: Reminder[];
  defaults: ReminderDefaults;
}

export interface RemindersPort extends Store<RemindersState> {
  /** Replace all reminders of a target with these offsets (NOTI-7: max 5). */
  setForTarget(targetType: 'todo' | 'event', targetId: string, offsetsMin: number[]): Promise<void>;
  setDefaults(offsetsMin: number[]): Promise<void>;
}

// ---- bookmarks --------------------------------------------------------------------------

export interface BookmarksState {
  bookmarks: Bookmark[];
  categories: BookmarkCategory[];
  loading: boolean;
}

export interface BookmarksPort extends Store<BookmarksState> {
  /** Saves a URL (the Core fetches OG metadata + classifies; offline => uncategorized). */
  create(url: string): Promise<Bookmark>;
  setRead(id: string, isRead: boolean): Promise<void>;
  move(id: string, categoryId: string | null): Promise<void>;
  remove(id: string): Promise<void>;
  createCategory(name: string): Promise<BookmarkCategory>;
  renameCategory(id: string, name: string): Promise<void>;
  /** BM-4: merge `fromId` into `intoId`. */
  mergeCategories(fromId: string, intoId: string): Promise<void>;
  removeCategory(id: string): Promise<void>;
}

// ---- 저장소 (storage) -------------------------------------------------------------------

export interface StorageState {
  /** Every folder, flat (`parent_id` null = top level). */
  folders: StorageFolder[];
  /** Every file of every folder, newest first. */
  files: StorageFile[];
  /** transfer ids that neither the server nor this PC has */
  notFound: readonly string[];
  loading: boolean;
}

export interface StoragePort extends Store<StorageState> {
  /** Rejects with the server's localized message for a taken name, a name length or a 4th level. */
  createFolder(name: string, parentId: string | null): Promise<StorageFolder>;
  renameFolder(id: string, name: string): Promise<void>;
  /** Subfolders go with it; files inside move to the top level. */
  deleteFolder(id: string): Promise<void>;
  /**
   * Uploads one file to the relay (kept until deleted), keeps a copy on this device and files it under `folderId`
   * (null = top level). Rejects, leaving no entry behind, when the upload or the filing fails.
   */
  upload(file: File, folderId: string | null, onProgress?: (p: { sent: number; total: number }) => void, signal?: AbortSignal): Promise<StorageFile>;
  /**
   * Files an upload that already exists (a 메모 attachment) under `folderId` without uploading again. Rejects when
   * that transfer already has a storage entry.
   */
  addExisting(file: { transferId: string; name: string; mime: string | null; size: number }, folderId: string | null): Promise<StorageFile>;
  moveFile(id: string, folderId: string | null): Promise<void>;
  renameFile(id: string, name: string): Promise<void>;
  /** Removes the entry and the server's copy; copies already on devices stay. */
  deleteFile(id: string): Promise<void>;
  /** Bytes the account keeps on the server and its limit. */
  usage(): Promise<StorageUsage>;
  /**
   * Asks for a file the relay no longer has. A PC that kept its copy uploads it again and the entry then points
   * at that upload (the file list changes by itself); nothing happens until such a PC is online.
   */
  requestRestore(id: string): Promise<void>;
}

// ---- 메모장 (notepad) -------------------------------------------------------------------

export interface NotepadState {
  /** Newest updated first; heads only (no full content). */
  notes: NotepadNoteHead[];
  loading: boolean;
}

/** One note followed live: `note` is null once it is gone (deleted on another device), undefined while loading. */
export interface NotepadNoteState {
  note: NotepadNote | null | undefined;
  loading: boolean;
}

export interface NotepadPort extends Store<NotepadState> {
  /** A store for one note that refreshes when the note changes on another device. Call it once per open note. */
  note(id: string): Store<NotepadNoteState>;
  create(content?: string): Promise<NotepadNote>;
  /** Replaces the whole content (last write wins). Rejects with a `TarryError` of code `note_not_found` when the note is gone. */
  update(id: string, content: string): Promise<NotepadNote>;
  remove(id: string): Promise<void>;
}

// ---- calendar ---------------------------------------------------------------------------

export interface CalendarState {
  events: CalendarEvent[];
  googleConnected: boolean;
  googleEmail: string | null;
  /** Every Google calendar of the account (primary first). Empty until connected. */
  calendars: GoogleCalendar[];
  /** false: the Google connection lacks the calendar-list permission, so only 'primary' syncs until reconnect. */
  canListCalendars: boolean;
  loading: boolean;
}

export interface EventDraft {
  title: string;
  description?: string | null;
  location?: string | null;
  allDay: boolean;
  startAt: string;
  endAt: string;
  /** Target calendar for a new event (default 'primary'). Existing events never move. */
  calendarId?: string;
}

export interface CalendarPort extends Store<CalendarState> {
  /** Starts Google OAuth (CAL-1). Resolves when connected. */
  connectGoogle(): Promise<void>;
  /** Sync a calendar into Tarry or stop syncing it (its events leave Tarry; Google itself is untouched). The own calendar ('primary') may be turned off too: only events Tarry has synced from Google leave, Tarry-only ones stay and are pushed to Google when it is turned on again. */
  setCalendarSelected(calendarId: string, selected: boolean): Promise<void>;
  /** View-only: keep a synced calendar out of the calendar views (instant both ways). */
  setCalendarHidden(calendarId: string, hidden: boolean): Promise<void>;
  /** Pull the latest events from Google right now. */
  syncNow(): Promise<void>;
  create(draft: EventDraft): Promise<CalendarEvent>;
  update(id: string, patch: Partial<EventDraft>): Promise<void>;
  remove(id: string): Promise<void>;
}

// ---- wiki (the 기억 screen) -------------------------------------------------------------

/** The Core PC's wiki as a knowledge graph. Like memory, it lives only on the Core: every call needs it online. */
export interface WikiPort {
  graph(): Promise<WikiGraph>;
  page(id: string): Promise<WikiPage>;
  search(query: string): Promise<WikiNode[]>;
  /** 잊기: a remembered conversation is deleted, a 보관소 item stays there and is only left out, a topic is removed. */
  forget(id: string): Promise<void>;
}

// ---- subscription / settings ------------------------------------------------------------

export interface SubscriptionPort extends Store<Subscription | null> {}

export interface SettingsState {
  /** PRD 7.1: restrict agent file access to these folders (empty = no restriction). */
  workspaceFolders: string[];
  autoStartOnLogin: boolean;
  /** Engines may create and edit files inside the working folders. */
  allowWrites: boolean;
  /** Model and thinking level per engine. A missing value means the engine's own default. */
  engineOptions: EngineOptions;
}

/** Thinking: an effort level for Claude and Codex, 'on' or 'off' for Ollama. */
export interface EngineOption {
  model?: string;
  /** Wiki and light-task models; unset follows the engine default. */
  wikiModel?: string;
  lightModel?: string;
  thinking?: string;
}
export type EngineOptionPatch = Partial<Record<'model' | 'wikiModel' | 'lightModel' | 'thinking', string | null>>;
export type EngineOptions = Partial<Record<Engine, EngineOption>>;

export interface SettingsPort extends Store<SettingsState> {
  addWorkspaceFolder(path: string): Promise<void>;
  removeWorkspaceFolder(path: string): Promise<void>;
  setAutoStart(enabled: boolean): Promise<void>;
  setAllowWrites(enabled: boolean): Promise<void>;
  /** Set or clear (null) the model or thinking level of one engine. */
  setEngineOption(engine: Engine, patch: EngineOptionPatch): Promise<void>;
}

// ---- skills and MCP ---------------------------------------------------------------------

/** The assistant's own registry of agent skills and MCP servers (Core PC only; the runtime owns it). */
export interface CatalogPort {
  get(): Promise<CatalogView>;
  /** `source` is a folder path or a GitHub URL. */
  installSkill(source: string, replace?: boolean): Promise<void>;
  removeSkill(name: string): Promise<void>;
  addMcp(name: string, server: McpServerSpec, replace?: boolean): Promise<void>;
  removeMcp(name: string): Promise<void>;
  setEnabled(kind: 'skill' | 'mcp', name: string, enabled: boolean): Promise<void>;
  /** Adopt an item found in another tool's config. */
  importFound(kind: 'skill' | 'mcp', name: string): Promise<void>;
}

// ---- Gmail ------------------------------------------------------------------------------

/** What the runtime reports about the Gmail connection (`gmail_status`). */
export interface GmailStatus {
  /** The app has a Google client id; without one the feature is not ready yet. */
  configured: boolean;
  connected: boolean;
  email?: string;
  /** Google rejected the stored login: connect again. */
  needsReconnect?: boolean;
}

/** Gmail lives in the Core PC runtime; every call is a control command. */
export interface GmailPort {
  /** `null` when the runtime is not running or cannot be reached. */
  status(): Promise<GmailStatus | null>;
  /** Starts the sign-in and opens the Google page in the browser. Resolves once the page was opened. */
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /** Status pushed by the runtime when a connect finished or failed. Returns the unsubscribe function. */
  subscribe(cb: (s: GmailStatus) => void): () => void;
}

// ---- AI usage ---------------------------------------------------------------------------

export type UsageKind = 'chat' | 'wiki' | 'summary' | 'title' | 'bookmark' | 'other';

export interface UsageTotals {
  /** Estimated, in USD. */
  costUsd: number;
  runs: number;
  tokens: number;
}

/** What the AI engine used on the Core PC (`usage_get`). Costs are the engine's own estimate. */
export interface UsageSummary {
  today: UsageTotals;
  last7: UsageTotals;
  last30: UsageTotals;
  /** Last 30 days, biggest first. */
  byKind: (UsageTotals & { kind: UsageKind })[];
  /** Runs whose engine reported no cost: tokens only. */
  unpricedRuns: number;
}

export interface ModelsState {
  catalog: ModelCatalogData;
  unavailable: ModelUnavailableNotice[];
}
export interface ModelsPort extends Store<ModelsState> {
  refresh(): Promise<void>;
}

export interface UsagePort {
  /** `null` when the runtime is not running, cannot be reached, or is too old to know. */
  summary(): Promise<UsageSummary | null>;
}

// ---- language ---------------------------------------------------------------------------

/** Account-level UI language (`profiles.locale`). `get()` is `null` when it is unavailable or invalid. */
export interface LanguagePort {
  get(): Promise<'ko' | 'en' | null>;
  set(lang: 'ko' | 'en'): Promise<void>;
}

/**
 * Account-level theme (`user_metadata.theme`), shared by every device of the account.
 * `get()` is `null` when it was never set; it rejects when the account cannot be read (offline).
 */
export interface ThemeAccountPort {
  get(): Promise<'system' | 'light' | 'dark' | null>;
  set(pref: 'system' | 'light' | 'dark'): Promise<void>;
}

// ---- the client -------------------------------------------------------------------------

export interface TarryClient {
  readonly mode: 'mock' | 'live';
  auth: AuthPort;
  core: CorePort;
  devices: DevicesPort;
  profile: ProfilePort;
  chat: ChatPort;
  todos: TodosPort;
  reminders: RemindersPort;
  bookmarks: BookmarksPort;
  storage: StoragePort;
  notepad: NotepadPort;
  calendar: CalendarPort;
  wiki: WikiPort;
  subscription: SubscriptionPort;
  settings: SettingsPort;
  catalog: CatalogPort;
  gmail: GmailPort;
  usage: UsagePort;
  models: ModelsPort;
  language: LanguagePort;
  /** Live only: the theme follows the account across devices. Without it the theme stays local. */
  theme?: ThemeAccountPort;
  /** Mock-only knobs (offline simulation, ...). Undefined on a live client. */
  mockControls?: MockControls;
  dispose(): void;
}

export interface MockControls {
  setCoreOnline(online: boolean): void;
  setGoogleConnected(connected: boolean): void;
  /** Simulates another device changing a note's content. */
  editNotepadElsewhere(id: string, content: string): void;
  /** Simulates another device deleting a note. */
  deleteNotepadElsewhere(id: string): void;
}

/**
 * Data seam for the mobile app. Screens only talk to the hooks in `./hooks.ts`, which read
 * these ports from `TarryDataProvider`. Phase 1 ships an in-memory adapter (`./mock.ts`);
 * phase 2 swaps in an adapter backed by `@tarry/client` (Supabase + Realtime + AG-UI).
 *
 * Conventions
 * - Every readable piece of state is a `Store<T>` (subscribe + immutable snapshot) so it can be
 *   backed by React state, Realtime channels or a cache with `useSyncExternalStore`.
 * - Entity types come from `@tarry/shared` (rows mirror the DB, snake_case).
 * - Expected failures are returned as `Result` with Korean user-facing messages; unexpected
 *   ones throw.
 */
import type { SurfaceStore } from '@tarry/a2ui';
import type {
  AgentCatalog,
  AgentProfile,
  Bookmark,
  BookmarkCategory,
  CalendarEvent,
  GoogleCalendar,
  Device,
  DevicePlatform,
  Engine,
  GoogleAccountPublic,
  MemoryStatus,
  MessageRole,
  MessageStatus,
  PlannedReminder,
  Profile,
  StorageFile,
  StorageFolder,
  ReminderPlan,
  Subscription,
  Todo,
  TodoCategory,
  Conversation,
  WikiEdge,
  WikiNode,
  WikiPage,
  WikiStats,
} from '@tarry/shared';
import type { StorageUsage } from '@tarry/client';

export type { StorageUsage };

export type Unsubscribe = () => void;

export interface Store<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): Unsubscribe;
}

/** `cancelled` marks a failure the user asked for (an upload they stopped): the UI stays silent instead of showing `error`. */
export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string; cancelled?: true };

// ---- auth ------------------------------------------------------------------

export interface AuthSession {
  userId: string;
  email: string;
}

export interface AuthState {
  /** `loading` while the persisted session is being restored. */
  status: 'loading' | 'signedOut' | 'signedIn';
  session: AuthSession | null;
}

/** Sign-in through another account. Each one must also be switched on in the Supabase project. */
export type SignInProvider = 'google' | 'apple';

export interface AuthPort {
  state: Store<AuthState>;
  signInWithPassword(email: string, password: string): Promise<Result>;
  signUp(email: string, password: string): Promise<Result<{ needsEmailConfirmation: boolean }>>;
  /** Sends a 6 digit one-time code to the email (sign-in or sign-up confirmation). */
  requestEmailOtp(email: string): Promise<Result>;
  verifyEmailOtp(email: string, code: string): Promise<Result>;
  /**
   * Opens the provider's consent page in the system auth sheet and signs in when it comes back.
   * `cancelled` = the person closed the sheet or said no: not an error, nothing to show.
   */
  signInWithProvider(provider: SignInProvider): Promise<Result<{ cancelled: boolean }>>;
  /** Deep link `tarry://auth/callback?...` (magic link, OAuth return). */
  handleAuthCallbackUrl(url: string): Promise<Result>;
  signOut(): Promise<void>;
}

// ---- devices & pairing -----------------------------------------------------

export interface RegisterDeviceInput {
  name: string;
  platform: DevicePlatform;
  /** Ed25519 public key, base64. Optional: the real adapter generates the key pair itself while pairing. */
  publicKey?: string;
}

/** Whether this phone has its device row. `limit` = the account already has the most devices it can. */
export type DeviceRegistration = 'pending' | 'ready' | 'limit' | 'failed';

export interface DevicesState {
  loading: boolean;
  devices: Device[];
  /** `devices.id` of this phone once registered, else null. */
  thisDeviceId: string | null;
  registration: DeviceRegistration;
}

export interface DevicesPort {
  state: Store<DevicesState>;
  /** Registers this phone for the signed-in account. Never rejects; the outcome is in `state.registration`. */
  ensureRegistered(): Promise<void>;
  /** Removes a device and ends its login; signing out this phone ends the local session too. */
  signOutDevice(deviceId: string): Promise<Result>;
  /** Pair this phone with the Core PC using the 6 digit code from its QR / screen (PRD 4.3). */
  pairWithCode(code: string, device: RegisterDeviceInput): Promise<Result<{ deviceId: string }>>;
  /** Saved to `devices.push_token` (APNs/FCM token). */
  updatePushToken(token: string | null): Promise<void>;
  revokeDevice(deviceId: string): Promise<Result>;
  /** Force release step 1: checks the password and emails a verification code to the account. */
  requestForceReleaseCode(password: string): Promise<Result>;
  /** PRD 4.2 / 8.5: step 2, verifies the emailed code (re-auth) and releases the Core device. */
  forceReleaseCore(input: { emailCode: string }): Promise<Result>;
}

// ---- core status -----------------------------------------------------------

export interface CoreStatus {
  /** Derived from `devices.last_seen_at` (> 90 s old => offline). */
  online: boolean;
  /** Core device row exists (a PC is registered as Core). */
  hasCore: boolean;
  coreName: string | null;
  engine: Engine | null;
  availableEngines: Engine[];
  /** AI is on while the account has an active Core device; null until that is known. */
  aiEnabled: boolean | null;
  /** Number of queued jobs waiting for the Core. */
  queueLength: number;
  memoryStatus: MemoryStatus;
  /** The Core device's `memory_enabled` switch. The wiki needs only this, not the ai-memory process. */
  memoryEnabled: boolean;
  /** Secret-free skills and MCP summary the PC publishes on the core device row; null when missing or invalid. */
  agentCatalog: AgentCatalog | null;
  lastSeenAt: string | null;
}

export interface CorePort {
  state: Store<CoreStatus>;
  selectEngine(engine: Engine): Promise<void>;
}

// ---- chat ------------------------------------------------------------------

export interface ToolCallSummary {
  id: string;
  name: string;
  /** Korean one-liner, e.g. "할 일 만들기 · 보고서 쓰기". */
  label: string;
  status: 'running' | 'done' | 'error';
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string | null;
  size: number | null;
  kind: 'image' | 'file';
  /** Local uri for outgoing/received files. */
  uri: string | null;
  transfer: 'uploading' | 'ready' | 'expired' | 'failed';
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  status: MessageStatus;
  createdAt: string;
  engine: string | null;
  toolCalls: ToolCallSummary[];
  attachments: ChatAttachment[];
  /** Surface ids of A2UI surfaces rendered under the message. */
  surfaceIds: string[];
  /** Store holding those surfaces (live or persisted); null when the message has none. */
  surfaces?: SurfaceStore | null;
  /** For user messages: `queued` means the Core PC has not picked the job up yet. */
  delivery: 'sent' | 'queued' | 'failed';
  /** Set when the user edited the text of this message (user messages only). */
  editedAt?: string | null;
  /** Id of the message this one comments on (a reply to one of the agent's bubbles); null or absent when it is not a comment. */
  replyToId?: string | null;
}

export interface OutgoingAttachment {
  name: string;
  uri: string;
  mimeType: string | null;
  size: number | null;
  kind: 'image' | 'file';
}

export interface SendMessageInput {
  conversationId: string;
  text: string;
  engine?: Engine;
  attachments?: OutgoingAttachment[];
  /** The agent bubble this message comments on. */
  replyToId?: string;
  /** The 메모장 note open next to the small chat, so the agent knows what "this note" is. */
  openNoteId?: string;
}

/** One message that matched a keyword search (the user's own words in a chat or in 보관소, or the agent's). */
export interface SearchHit {
  messageId: string;
  conversationId: string;
  role: 'user' | 'agent';
  text: string;
  /** ISO moment the message was written. */
  createdAt: string;
}

export interface ChatPort {
  conversations: Store<Conversation[]>;
  /** Messages are ordered oldest -> newest. */
  messages(conversationId: string): Store<ChatMessage[]>;
  createConversation(): Promise<Conversation>;
  /** The most recent *chat* conversation (never 보관소), or a new one when the account has none (waits for the list to load). */
  ensureConversation(): Promise<Conversation>;
  /** Inserts the user message and the signed `agent_jobs` row. */
  send(input: SendMessageInput): Promise<Result<{ messageId: string }>>;
  /**
   * Stops a message that is still uploading its files (the `local:` id of its pending bubble). The bubble goes away, no
   * message is created, files already on the relay are deleted (best effort) and the `send` call resolves with
   * `{ ok: false, cancelled: true }`. Unknown ids are ignored.
   */
  cancelSend(pendingMessageId: string): void;
  deleteConversation(conversationId: string): Promise<Result>;
  /** Edit the text of one of the user's own messages (chat or 보관소). The agent is not asked again. */
  editMessage(id: string, text: string): Promise<Result>;
  /**
   * 보관소: delete one of the user's own notes. Files that also sit in 저장소 stay there; the relay copy of any other
   * file goes too. On failure the note is back in the list.
   */
  deleteMessage(messageId: string): Promise<Result>;
  /** CHAT-8: delete a conversation's messages older than `before` (ISO). */
  deleteMessagesBefore(conversationId: string, before: string): Promise<Result>;
  /**
   * 보관소: delete one file of a note (relay blob + the note's reference, like the PC). A note left with no text
   * and no files disappears.
   */
  deleteAttachment(messageId: string, attachmentId: string): Promise<Result>;
  /**
   * 보관소: take one file out of its note but keep it in 저장소 (filed in `folderId`, or at the top level,
   * when it has no entry yet).
   * Nothing is deleted from the relay. A note left with no text and no files disappears.
   */
  hideAttachment(messageId: string, attachment: ChatAttachment, folderId?: string | null): Promise<Result>;
  /** Messages in every conversation (and 보관소) that contain `keyword`, newest first. A blank keyword finds nothing. */
  search(keyword: string): Promise<Result<SearchHit[]>>;
  /**
   * Makes sure a conversation's messages reach back to `createdAt` (ISO), so a hit older than what is loaded can be
   * shown. Resolves once the messages are there; stays loaded for the rest of the session.
   */
  revealMessage(conversationId: string, createdAt: string): Promise<Result>;
}

// ---- todos & reminders -----------------------------------------------------

export interface TodosState {
  loading: boolean;
  categories: TodoCategory[];
  todos: Todo[];
}

export interface CreateTodoInput {
  title: string;
  categoryId: string | null;
  dueAt: string | null;
  /** Free-form note; blank is stored as null. */
  memo?: string | null;
  /** Offsets in minutes. `undefined` = use the user's defaults, `[]` = no reminders. */
  reminderOffsetsMin?: number[];
}

export interface UpdateTodoInput {
  title?: string;
  categoryId?: string | null;
  dueAt?: string | null;
  memo?: string | null;
  reminderOffsetsMin?: number[];
}

export interface PlanSummary {
  /** Reminders that will fire. */
  schedule: PlannedReminder[];
  /** NOTI-9: dropped because their time is already past. */
  skippedCount: number;
  /** "1시간 뒤 마감이에요" etc. (Korean, from @tarry/shared; show it through `i18n/sharedText`). */
  remainingText: string;
  /** Milliseconds until the target; lets the UI build the sentence in the active language. */
  remainingMs: number;
  targetPassed: boolean;
}

export function summarizePlan(plan: ReminderPlan): PlanSummary {
  return {
    schedule: plan.schedule,
    skippedCount: plan.skipped.length,
    remainingText: plan.remainingText,
    remainingMs: plan.remainingMs,
    targetPassed: plan.targetPassed,
  };
}

export interface TodosPort {
  state: Store<TodosState>;
  createTodo(input: CreateTodoInput): Promise<Result<{ todo: Todo; plan: PlanSummary | null }>>;
  updateTodo(id: string, patch: UpdateTodoInput): Promise<Result<{ todo: Todo; plan: PlanSummary | null }>>;
  setDone(id: string, done: boolean): Promise<Result>;
  deleteTodo(id: string): Promise<Result>;
  /** Used by "undo" after a swipe delete. */
  restoreTodo(todo: Todo): Promise<Result>;
  createCategory(name: string): Promise<Result<TodoCategory>>;
  renameCategory(id: string, name: string): Promise<Result>;
  /** The new order of the categories: every category id, first to last. */
  reorderCategories(ids: string[]): Promise<Result>;
  deleteCategory(id: string): Promise<Result>;
  /** Tasks as they now appear, first to last. They swap among the places they held; tasks not listed keep theirs. */
  reorder(ids: string[]): Promise<Result>;
}

export interface RemindersState {
  /** User-wide defaults in minutes before (settings, NOTI-3). */
  defaults: number[];
  /** Saved reminder offsets by `${targetType}:${targetId}` (non default, explicit). */
  byTarget: Record<string, number[]>;
}

export interface RemindersPort {
  state: Store<RemindersState>;
  setDefaults(offsetsMin: number[]): Promise<Result>;
  setForTarget(targetType: 'todo' | 'event', targetId: string, offsetsMin: number[]): Promise<Result>;
}

// ---- bookmarks -------------------------------------------------------------

export interface BookmarksState {
  loading: boolean;
  categories: BookmarkCategory[];
  bookmarks: Bookmark[];
}

export interface BookmarksPort {
  state: Store<BookmarksState>;
  add(url: string): Promise<Result<Bookmark>>;
  setRead(id: string, isRead: boolean): Promise<Result>;
  setCategory(id: string, categoryId: string | null): Promise<Result>;
  remove(id: string): Promise<Result>;
  createCategory(name: string): Promise<Result<BookmarkCategory>>;
  renameCategory(id: string, name: string): Promise<Result>;
}

// ---- storage (저장소 tab of 보관소) ------------------------------------------------

export interface StorageState {
  loading: boolean;
  /** Every folder, flat; `parent_id` null = top level. */
  folders: StorageFolder[];
  /** Every file, newest first. */
  files: StorageFile[];
  /** Transfer ids that neither the server nor this phone has. */
  notFound: readonly string[];
}

export interface StoragePort {
  state: Store<StorageState>;
  /** `parentId` null = top level. Rejects a duplicate name in the same folder and anything deeper than 3 levels. */
  createFolder(name: string, parentId: string | null): Promise<Result<StorageFolder>>;
  renameFolder(id: string, name: string): Promise<Result>;
  /** Subfolders go too; files inside move to the top level. */
  deleteFolder(id: string): Promise<Result>;
  /** Bytes the account keeps on the server and its limit. */
  usage(): Promise<Result<StorageUsage>>;
  /**
   * Sends the file to the relay (kept until deleted, like notes) and files it under `folderId` (null = top level).
   * Aborting `opts.signal` stops it: nothing is filed, the relay copy is deleted (best effort) and the result is a failure.
   */
  upload(file: OutgoingAttachment, folderId: string | null, opts?: { signal?: AbortSignal }): Promise<Result<StorageFile>>;
  /**
   * Files an upload that is already on the relay (a memo attachment) under `folderId`, without sending it again.
   * Rejects a transfer that already has a storage entry.
   */
  addExisting(file: { transferId: string; name: string; mimeType: string | null; size: number }, folderId: string | null): Promise<Result<StorageFile>>;
  moveFile(id: string, folderId: string | null): Promise<Result>;
  renameFile(id: string, fileName: string): Promise<Result>;
  deleteFile(id: string): Promise<Result>;
  /**
   * Asks the Core PC to upload the file again after the relay dropped it. The PC answers by pointing the row at a new
   * transfer, which reaches `state` by itself; this only records the request.
   */
  requestRestore(id: string): Promise<Result<StorageFile>>;
}

// ---- notepad (메모장 tab of 보관소) --------------------------------------------------

/** One row of the list: the note without its text (just the first lines, enough for a title and a preview). */
export interface NotepadHead {
  id: string;
  head: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotepadNote extends NotepadHead {
  /** Markdown source. */
  content: string;
}

export interface NotepadState {
  loading: boolean;
  /** Newest updated first. */
  notes: NotepadHead[];
}

/**
 * A failed write. `gone` = the note no longer exists (deleted on another device), `tooLong` = over the length limit
 * (`error` is then the message to show); anything else is a plain failure such as a lost connection.
 */
export type NotepadFailure = { ok: false; error: string; reason?: 'gone' | 'tooLong' };
export type NotepadResult<T = void> = { ok: true; value: T } | NotepadFailure;

export interface NotepadPort {
  state: Store<NotepadState>;
  /** The whole note; `null` when it does not exist (any more). */
  get(id: string): Promise<Result<NotepadNote | null>>;
  create(content?: string): Promise<NotepadResult<NotepadNote>>;
  /** Replaces the whole text (last write wins). */
  update(id: string, content: string): Promise<NotepadResult<NotepadNote>>;
  remove(id: string): Promise<Result>;
}

// ---- calendar --------------------------------------------------------------

export interface CalendarState {
  loading: boolean;
  /** null = Google not connected (CAL-1 gate). */
  google: GoogleAccountPublic | null;
  events: CalendarEvent[];
  /** The account's Google calendars (primary first); empty until connected. */
  calendars: GoogleCalendar[];
  /** false = only the primary calendar syncs until Google is reconnected. */
  canListCalendars: boolean;
}

export interface EventInput {
  title: string;
  description?: string | null;
  location?: string | null;
  allDay: boolean;
  startAt: string;
  endAt: string;
  reminderOffsetsMin?: number[];
  /** Target calendar for a new event (default 'primary'). */
  calendarId?: string;
}

export interface CalendarPort {
  state: Store<CalendarState>;
  /** Starts Google OAuth (opens the system browser; returns after the callback). */
  connectGoogle(): Promise<Result>;
  createEvent(input: EventInput): Promise<Result<{ event: CalendarEvent; plan: PlanSummary | null }>>;
  updateEvent(id: string, input: Partial<EventInput>): Promise<Result<{ event: CalendarEvent; plan: PlanSummary | null }>>;
  deleteEvent(id: string): Promise<Result>;
  /** Sync a calendar into Tarry or stop syncing it (its events leave Tarry; Google is untouched). */
  setCalendarSelected(calendarId: string, selected: boolean): Promise<Result>;
  /** View-only: keep a synced calendar out of the calendar views (instant both ways). */
  setCalendarHidden(calendarId: string, hidden: boolean): Promise<Result>;
  syncNow(): Promise<Result>;
}

// ---- memory ----------------------------------------------------------------

export interface MemoryItem {
  /** ai-memory page path, the key for delete. */
  path: string;
  title: string;
  snippet: string;
  project: string;
  /** Tarry's own chat records, engine handoffs, or anything else ai-memory holds. */
  kind: 'conversation' | 'handoff' | 'note';
  /** null when ai-memory did not say (search hits outside the recent window). */
  updatedAt: string | null;
}

export interface MemoryState {
  /**
   * idle: nothing requested yet; loading: job in flight; ready: items valid;
   * offline: Core PC is offline (jobs would only queue); unavailable: ai-memory is not installed
   * or off on Core; error: job failed.
   */
  status: 'idle' | 'loading' | 'ready' | 'offline' | 'unavailable' | 'error';
  items: MemoryItem[];
  query: string;
  error: string | null;
}

export interface MemoryPort {
  state: Store<MemoryState>;
  /** memory_list / memory_search jobs (empty query = list). */
  load(query?: string): Promise<void>;
  /** memory_delete job. */
  remove(path: string): Promise<Result>;
}

// ---- wiki (the 기억 screen's knowledge graph) ------------------------------

export interface WikiState {
  /** Same meaning as `MemoryState.status`; `unavailable` also covers a Core whose wiki could not start. */
  status: 'idle' | 'loading' | 'ready' | 'offline' | 'unavailable' | 'error';
  nodes: WikiNode[];
  edges: WikiEdge[];
  /** null until the first graph arrives. */
  stats: WikiStats | null;
  error: string | null;
}

export interface WikiPort {
  state: Store<WikiState>;
  /** wiki_graph job; a stale wiki starts catching up on the Core and `stats` says how far it is. */
  load(): Promise<void>;
  /** wiki_page job: the page as markdown plus its links and backlinks. */
  page(id: string): Promise<Result<WikiPage>>;
  /** wiki_search job. */
  search(query: string): Promise<Result<WikiNode[]>>;
  /** wiki_delete job ("잊기"); the node leaves the graph on success. */
  forget(id: string): Promise<Result>;
}

// ---- profile, subscription -------------------------------------------------

export interface ProfileState {
  loading: boolean;
  profile: Profile | null;
  agent: AgentProfile;
}

export interface UpdateAgentInput {
  name?: string;
  /** `dog-01`..`dog-11`. */
  presetId?: string;
}

export interface ProfilePort {
  state: Store<ProfileState>;
  updateAgent(input: UpdateAgentInput): Promise<Result>;
  updateDisplayName(name: string): Promise<Result>;
  /** `delete-account` edge function; requires the password. */
  deleteAccount(password: string): Promise<Result>;
}

export interface SubscriptionPort {
  state: Store<Subscription | null>;
}

// ---- support (tip jar) -----------------------------------------------------

export type SupportTierId = 'coffee' | 'meal' | 'chicken';

export interface SupportState {
  /** `unavailable` = the store cannot be reached (or has none of the products). */
  status: 'idle' | 'loading' | 'ready' | 'unavailable';
  /** `price` is the store's localized price, null until the store answers. */
  tiers: { id: SupportTierId; price: string | null }[];
}

export interface SupportPort {
  state: Store<SupportState>;
  /** Connects to the store and reads the prices. Safe to call again. */
  load(): Promise<void>;
  /** One-time consumable; nothing is unlocked. `cancelled` is not an error, `pending` waits for an approval. */
  buy(id: SupportTierId): Promise<Result<{ outcome: 'purchased' | 'cancelled' | 'pending' }>>;
  /** Closes the store connection (the screen closed). */
  release(): Promise<void>;
}

// ---- aggregate -------------------------------------------------------------

export interface TarryPorts {
  auth: AuthPort;
  devices: DevicesPort;
  core: CorePort;
  chat: ChatPort;
  todos: TodosPort;
  reminders: RemindersPort;
  bookmarks: BookmarksPort;
  storage: StoragePort;
  notepad: NotepadPort;
  calendar: CalendarPort;
  memory: MemoryPort;
  wiki: WikiPort;
  profile: ProfilePort;
  subscription: SubscriptionPort;
  support: SupportPort;
}

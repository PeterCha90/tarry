/**
 * The PC's data ports on top of `@tarry/client` (Supabase + Realtime + signed agent jobs).
 * Screens keep using the Store-based ports/hooks in `src/data`; this file is the live adapter.
 * Server state lives in the TanStack query cache shared with `@tarry/client/react`
 * (`TarryProvider`, A2UI data provider), so a realtime change refreshes both.
 */
import { QueryClient } from '@tanstack/react-query';
import {
  createClientPetKeeper,
  createTarryClient as createSdk,
  deriveAiEnabled,
  deriveCoreStatus,
  RESTORE_WAIT_MS,
  storageFileOf,
  type PetSnapshot,
  type TarryClient as Sdk,
} from '@tarry/client';
import { createTarryQueryClient, qk, runBelongsTo } from '@tarry/client/react';
import {
  INITIAL_SHARED_STATE,
  isOfferedEngine,
  SHIPPED_FLAGS,
  type AgentProfile,
  type Conversation,
  type Device,
  type Engine,
  type GoogleCalendar,
  type Message,
  type Reminder,
  type ReminderDefaults,
  type SharedState,
  type StorageFile,
  type Subscription,
  type Todo,
} from '@tarry/shared';
import { buildChatItems, deriveQueueState, describeError, TarryError, type ChatItem, type NotepadNoteHead, type OAuthProvider } from '@tarry/client';
import { withReorder } from '../../screens/todo/todoLogic';
import { parseAgentCatalog } from './agentCatalog';
import { OAuthTimeoutError, createProviderSignIn } from './oauthCallback';
import { LANGS, currentLanguage, defaultAgentName, t as tr } from '../../i18n';
import { imageMime } from '../../lib/attachmentLocal';
import type { NativeApi } from '../../native/bridge';
import type {
  AttachmentRef,
  AuthState,
  AuthUser,
  BookmarksState,
  CalendarState,
  ChatMessage,
  ChatState,
  CoreStatus,
  SearchHit,
  DevicesState,
  NotepadNoteState,
  NotepadState,
  PetState,
  ProfileState,
  RemindersState,
  SettingsState,
  StorageState,
  Store,
  TarryClient,
  TodosState,
  ToolCallSummary,
  SendInput,
} from '../ports';
import {
  createAuthStorage,
  createDeviceIdStore,
  createNativeKeyStore,
  createSettingsStore,
  safeStorage,
  type KeyValueStorage,
  type SettingsStore,
} from './platform';
import { createAllowWritesSetter, createEngineOptionSetter, createCatalogPort, createGmailPort, createUsagePort } from './localControls';
import { createPresenceBeat } from './presence';
import { createPetVault } from '../petVault';
import { sealJson } from '@tarry/relay/client';
import { createEncryptedRelay, createFileKeyProvider, type EncryptedRelay } from './relay';
import { createModelsStore } from './models';
import { createRuntimeController, type RuntimeController, type RuntimeView } from './runtime';
import { createServices, type Services } from './services';
import { createAiMemory, createAiSwitch } from './aiState';
import { createCopies } from './copies';
import { createPersonalNotes, personalFolderOf, type PersonalNotes } from './personalNotes';
import { createDeviceRegistration } from './deviceRegistration';
import { clockStore, createStore, derived, queryStore as queryStoreBase } from './stores';
import { installWindowFocus } from '../appFocus';
import { presetOnlyAgent } from '../agentProfile';

export interface LiveEnv {
  supabaseUrl: string;
  anonKey: string;
  relayUrl: string;
  ollamaModel?: string;
  googleDesktopClientId?: string;
  googleDesktopClientSecret?: string;
}

/** The folder id of the note-to-self chat's files, per user. */
const PERSONAL_FOLDER_KEY = 'tarry.pc.personalFolder.';
/** Messages read per request when every note-to-self message is wanted. */
const NOTE_PAGE = 500;

/** How often the row of a file asked for from another device is read while the user waits for it. */
const RESTORE_POLL_MS = 2_000;

export function readLiveEnv(env: Record<string, string | undefined>): LiveEnv | null {
  const supabaseUrl = env.VITE_SUPABASE_URL;
  const anonKey = env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) return null;
  return {
    supabaseUrl,
    anonKey,
    relayUrl: env.VITE_RELAY_URL ?? '',
    ...(env.VITE_TARRY_OLLAMA_MODEL ? { ollamaModel: env.VITE_TARRY_OLLAMA_MODEL } : {}),
    ...(env.VITE_GOOGLE_DESKTOP_CLIENT_ID?.trim() && env.VITE_GOOGLE_DESKTOP_CLIENT_SECRET?.trim()
      ? { googleDesktopClientId: env.VITE_GOOGLE_DESKTOP_CLIENT_ID.trim(), googleDesktopClientSecret: env.VITE_GOOGLE_DESKTOP_CLIENT_SECRET.trim() }
      : {}),
  };
}

export interface LiveHandle {
  /** The ports the screens use. */
  client: TarryClient;
  /** The underlying SDK (A2UI data provider, realtime). */
  sdk: Sdk;
  queryClient: QueryClient;
  runtime: RuntimeController;
  /** `native` with the runtime calls routed through the controller (config, SSE, token sync). */
  native: NativeApi;
  settings: SettingsStore;
  /** Seals what the user types in the identity / captcha cards with the account file key before it leaves the device. */
  sealSecret(value: unknown): Promise<string>;
  dispose(): void;
}

export interface CreateLiveClientOptions {
  env: LiveEnv;
  native: NativeApi;
  storage?: KeyValueStorage;
  fetch?: typeof fetch;
  /** Skip the background services / runtime auto start (tests). */
  autoStart?: boolean;
  queryClient?: QueryClient;
  /** Tests: provide the SDK. */
  sdk?: Sdk;
}

// ---- small helpers ----------------------------------------------------------------------

const NO_CONVERSATIONS: Conversation[] = [];
const NO_DEVICES: Device[] = [];
const NO_NOTES: NotepadNoteHead[] = [];
const NO_ENGINES: Engine[] = [];

const TOOL_LABEL_KEY = {
  render_ui: 'tool.renderUi',
  create_todo: 'tool.createTodo',
  list_todos: 'tool.listTodos',
  complete_todo: 'tool.completeTodo',
  create_event: 'tool.createEvent',
  list_events: 'tool.listEvents',
  save_bookmark: 'tool.saveBookmark',
  list_bookmarks: 'tool.listBookmarks',
  confirm_action: 'tool.confirmAction',
  memory_search: 'tool.memorySearch',
  memory_list: 'tool.memoryList',
  search_archive: 'tool.searchArchive',
  read_archive_item: 'tool.readArchiveItem',
  save_note: 'tool.saveNote',
  update_note: 'tool.updateNote',
  save_to_storage: 'tool.saveToStorage',
  search_wiki: 'tool.searchWiki',
  read_wiki_page: 'tool.readWikiPage',
  gov_doc_guide: 'tool.govDocGuide',
  request_identity: 'tool.requestIdentity',
  request_captcha: 'tool.requestCaptcha',
  browser_fill_secret: 'tool.browserFillSecret',
} as const;

export function toolSummary(name: string, detail?: string): string {
  const bare = name.replace(/^mcp__[a-z0-9-]+__/i, '');
  const key = (TOOL_LABEL_KEY as Record<string, (typeof TOOL_LABEL_KEY)[keyof typeof TOOL_LABEL_KEY]>)[bare];
  const label = key ? tr(key) : bare;
  return detail && !key ? `${label}: ${detail}` : label;
}

function toAuthUser(u: { id: string; email?: string | null; user_metadata?: Record<string, unknown> }): AuthUser {
  const name = u.user_metadata?.display_name;
  return { id: u.id, email: u.email ?? '', displayName: typeof name === 'string' && name ? name : null };
}

/** `ChatItem`s (persisted + streaming) -> the PC's ChatMessage rows. */
export function toChatMessages(items: readonly ChatItem[], messages: readonly Message[], conversationId: string, userId: string, now: () => string, transfers?: ReadonlyMap<string, AttachmentRef>): ChatMessage[] {
  const byId = new Map(messages.map((m) => [m.id, m]));
  return items.map((it) => {
    const base = it.messageId ? byId.get(it.messageId) : undefined;
    const tools: ToolCallSummary[] = it.toolCalls.map((c) => ({
      id: c.id,
      name: c.name,
      summary: toolSummary(c.name, c.detail),
      status: c.status,
    }));
    const ts = it.createdAt ?? base?.created_at ?? now();
    return {
      id: it.messageId ?? it.key,
      user_id: base?.user_id ?? userId,
      conversation_id: base?.conversation_id ?? conversationId,
      role: it.role,
      content: it.text,
      engine: base?.engine ?? null,
      device_id: base?.device_id ?? null,
      run_id: it.runId,
      status: it.status,
      surface_ids: it.surfaceIds,
      attachment_transfer_ids: it.attachmentTransferIds ?? [],
      created_at: ts,
      updated_at: base?.updated_at ?? ts,
      edited_at: base?.edited_at ?? null,
      toolCalls: tools,
      attachments: (it.attachmentTransferIds ?? []).map((id) => transfers?.get(id) ?? { id, name: tr('chat.attachment'), size: 0, mime: null }),
      surfaces: it.surfaces,
      error: it.error,
      delivery: it.delivery,
      // an old database has no column: undefined reads as null
      replyToId: base?.reply_to_id ?? null,
    };
  });
}

/** Memory status: what the running runtime reports, otherwise what the Core device row says. */
function memoryStatusOf(core: Device | null, shared: SharedState, coreRunning: boolean): CoreStatus['memoryStatus'] {
  if (!core) return 'off';
  if (coreRunning && shared !== INITIAL_SHARED_STATE) return shared.memoryStatus;
  return core.memory_enabled ? ((core.memory_status as CoreStatus['memoryStatus'] | null) ?? 'off') : 'off';
}

// ---- the client -------------------------------------------------------------------------

/**
 * Uploads each file and returns the transfer ids. With `keepLocalOn`, the file is also kept on this PC under its
 * transfer id: the agent reads chat files from that copy, not from the relay, so a failure here fails the send.
 */
export async function uploadAttachments(
  files: readonly File[] | undefined,
  send: (f: File, index: number) => Promise<{ transferId: string }>,
  keepLocalOn: Pick<NativeApi, 'saveAttachment'> | null,
): Promise<string[]> {
  const ids: string[] = [];
  for (const [index, f] of (files ?? []).entries()) {
    const { transferId } = await send(f, index);
    if (keepLocalOn && typeof keepLocalOn.saveAttachment === 'function') {
      await keepLocalOn.saveAttachment(transferId, f.name, new Uint8Array(await f.arrayBuffer()));
    }
    ids.push(transferId);
  }
  return ids;
}

/** How long sign-out waits for AI to turn off. */
const SIGN_OUT_TURN_OFF_MS = 3_000;

export function createLiveClient(opts: CreateLiveClientOptions): LiveHandle {
  const { env } = opts;
  const storage = opts.storage ?? safeStorage();
  const settings = createSettingsStore(storage);
  const deviceId = createDeviceIdStore(storage);
  const qc = opts.queryClient ?? createTarryQueryClient();
  installWindowFocus();
  const nativeRaw = opts.native;
  const copies = createCopies(nativeRaw, storage);

  // relay + SDK are created together: the relay needs the SDK's supabase for tokens
  let sdkRef: Sdk | null = null;
  const sdkOrThrow = (): Sdk => {
    if (!sdkRef) throw new Error('client not ready');
    return sdkRef;
  };
  const fileKey = createFileKeyProvider({
    async userId() {
      const { data } = await sdkOrThrow().supabase.auth.getSession();
      const id = data.session?.user.id;
      if (!id) throw new Error('not signed in');
      return id;
    },
    async getUserMetadata() {
      // getUser() reports network and server errors in `error` instead of throwing
      const { data, error } = await sdkOrThrow().supabase.auth.getUser();
      if (error) throw error;
      if (!data.user) throw new Error('not signed in');
      return (data.user.user_metadata as Record<string, unknown> | undefined) ?? null;
    },
    async setUserMetadata(meta) {
      const { error } = await sdkOrThrow().supabase.auth.updateUser({ data: meta });
      if (error) throw error;
    },
  });
  const relay: EncryptedRelay | null = env.relayUrl
    ? createEncryptedRelay({
        baseUrl: env.relayUrl,
        getFileKey: fileKey,
        ...(opts.fetch ? { fetch: opts.fetch } : {}),
        async getToken() {
          const sdk = sdkOrThrow();
          const id = deviceId.getSnapshot();
          const { data, error } = await sdk.supabase.functions.invoke('relay-token', { body: id ? { device_id: id } : {} });
          if (error) throw error;
          const token = (data as { token?: unknown } | null)?.token;
          if (typeof token !== 'string') throw new Error('relay-token returned no token');
          return token;
        },
      })
    : null;

  const sdk: Sdk =
    opts.sdk ??
    createSdk({
      supabaseUrl: env.supabaseUrl,
      anonKey: env.anonKey,
      storage: createAuthStorage(storage),
      storageKey: 'tarry.pc.auth',
      keyStore: createNativeKeyStore(nativeRaw, storage, deviceId),
      flags: SHIPPED_FLAGS,
      relayUrl: env.relayUrl,
      ...(relay ? { relay } : {}),
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    });
  sdkRef = sdk;

  const clock = clockStore(10_000);
  const nowIso = () => new Date().toISOString();

  // ---- this PC's device row -----------------------------------------------------------
  const registration = createDeviceRegistration({
    storage,
    deviceId,
    ensureRegistered: (input) => sdkOrThrow().devices.ensureRegistered(input),
    // the Ed25519 key pair is generated by Rust; only the public half leaves the keychain
    describeThisPc: async () => ({
      type: 'pc',
      name: tr('onboarding.register.defaultName'),
      platform: await nativeRaw.platform(),
      publicKey: await nativeRaw.devicePublicKey(),
    }),
    async listDevices() {
      // without a login the server hides every row, which must not read as "signed out elsewhere"
      const { data } = await sdkOrThrow().supabase.auth.getSession();
      if (!data.session) throw new Error('not signed in');
      return sdkOrThrow().devices.list({ includeRevoked: false });
    },
    onRegistered: () => invalidate(qk.devices),
    onSignedOut: () => leaveThisPc(),
  });

  // ---- auth ---------------------------------------------------------------------------
  const authStore = createStore<AuthState>({ status: 'loading' });
  /** Whose data the query cache may hold: survives a sign-out in between. */
  let cachedUserId: string | null = null;
  let personal: PersonalNotes | null = null;
  let sessionUser: string | null = null;
  /** The signed-in user's catch-up of note files is done: no reason to read the note history again. */
  let caughtUp = false;
  const applySession = (session: { user: { id: string; email?: string | null; user_metadata?: Record<string, unknown> } } | null) => {
    const next = session?.user.id ?? null;
    if (next !== sessionUser) {
      personal?.reset();
      caughtUp = false;
    }
    sessionUser = next;
    if (!session) {
      registration.setUser(null);
      authStore.set({ status: 'signedOut' });
      return;
    }
    const user = toAuthUser(session.user);
    const prev = authStore.getSnapshot();
    if (prev.status === 'signedIn' && prev.user.id === user.id && prev.user.email === user.email && prev.user.displayName === user.displayName) return;
    // the previous account's devices must not answer for this one, not even until the refetch
    if (cachedUserId && cachedUserId !== user.id) qc.removeQueries({ queryKey: qk.devices });
    cachedUserId = user.id;
    registration.setUser(user.id);
    // anything cached before sign-in (an empty device list ...) is stale now
    if (prev.status !== 'signedIn' || prev.user.id !== user.id) void qc.invalidateQueries({ queryKey: qk.root });
    authStore.set({ status: 'signedIn', user });
  };
  void sdk.auth.getSession().then(applySession, () => applySession(null));
  const offAuth = sdk.auth.onAuthStateChange((_e, session) => applySession(session));
  const gate = derived([authStore], (a) => a.status === 'signedIn');
  const queryStore = <T,>(key: readonly unknown[], fn: () => Promise<T>) => queryStoreBase(qc, key, fn, gate);

  // ---- the puppy ----------------------------------------------------------------------
  // one keeper for this PC's copy of the record: the dog's window is told, and reads nothing itself
  const petKeeper = createClientPetKeeper(sdk, createPetVault(storage));
  const petKey = [...qk.pet, 'pc'];
  type HeldPet = PetSnapshot & { userId: string };
  const petUser = () => {
    const a = authStore.getSnapshot();
    return a.status === 'signedIn' ? a.user.id : null;
  };
  // the keeper answers without a connection too
  qc.setQueryDefaults(qk.pet, { networkMode: 'always' });
  const petQ = queryStore(petKey, async (): Promise<HeldPet | null> => {
    // the session's user, not the auth store's: at a switch of account the queries are read again before the store says so
    const userId = sessionUser;
    return userId ? { userId, ...(await petKeeper.load(userId)) } : null;
  });
  const NO_PET: PetState = { record: null, online: true };
  /** Its record could not be read: not the same as still loading. */
  const UNREAD: PetState = { record: null, online: false };
  const pet: TarryClient['pet'] = {
    // what another account left in the cache is never shown
    ...derived([petQ, authStore], ({ data, error }, a): PetState => {
      if (a.status !== 'signedIn') return NO_PET;
      if (data && data.userId === a.user.id) return { record: data.record, online: data.online };
      return error ? UNREAD : NO_PET;
    }),
    async care(action) {
      const userId = petUser();
      if (!userId) return;
      try {
        const snapshot = await petKeeper.care(userId, action);
        if (petUser() === userId) qc.setQueryData<HeldPet>(petKey, { userId, ...snapshot });
      } catch (e) {
        if (e instanceof TarryError && e.code === 'pet_offline') qc.setQueryData<HeldPet | null>(petKey, (held) => held && { ...held, online: false });
        throw e;
      }
    },
    async forget() {
      const userId = petUser();
      if (!userId) return;
      await petKeeper.forget(userId);
      qc.removeQueries({ queryKey: petKey });
    },
  };

  // ---- runtime ------------------------------------------------------------------------
  // the store needs the runtime for control commands and the runtime needs the store for status lines
  let modelsStore: ReturnType<typeof createModelsStore> | null = null;
  const runtime = createRuntimeController({
    onModelStatus: (line) => modelsStore?.onStatus(line),
    onReady: () => void modelsStore?.pull(),
    native: nativeRaw,
    sdk,
    supabaseUrl: env.supabaseUrl,
    anonKey: env.anonKey,
    settings,
    getDeviceId: () => deviceId.getSnapshot(),
    ...(env.relayUrl ? { relayUrl: env.relayUrl } : {}),
    ...(env.ollamaModel ? { ollamaModel: env.ollamaModel } : {}),
    ...(env.googleDesktopClientId && env.googleDesktopClientSecret ? { googleDesktopClientId: env.googleDesktopClientId, googleDesktopClientSecret: env.googleDesktopClientSecret } : {}),
    // read lazily: devicesQ is created below and only consulted when the runtime starts
    memoryWanted: () => {
      const id = deviceId.getSnapshot();
      return (devicesQ.getSnapshot().data ?? []).some((d) => d.id === id && d.memory_enabled === true);
    },
    onRevoked: () => {
      void qc.invalidateQueries({ queryKey: qk.devices });
      // the sidecar's word is checked against the server before this PC signs out
      void registration.verify([]);
    },
    onNotCore: () => {
      demoted = true;
      void qc.invalidateQueries({ queryKey: qk.devices });
    },
  });
  /** The sidecar left as "not the Core": no auto start until the device list says so too. */
  let demoted = false;

  modelsStore = createModelsStore(runtime);

  // ---- devices / core -----------------------------------------------------------------
  const devicesQ = queryStore([...qk.deviceList, false], () => sdk.devices.list({ includeRevoked: false }));
  const devicesStore: Store<DevicesState> = derived([devicesQ, deviceId, registration.state], (q, id, reg) => ({
    devices: q.data ?? NO_DEVICES,
    thisDeviceId: id,
    registration: reg,
    loading: q.loading,
  }));
  const aiMemory = createAiMemory(storage);

  const liveStore = sdk.live as unknown as Store<ReturnType<Sdk['live']['getSnapshot']>>;

  const coreStore: Store<CoreStatus> = derived([devicesStore, liveStore, runtime, settings, clock, devicesQ, authStore], (d, live, rt, s, _tick, q, a) => {
    const status = deriveCoreStatus(d.devices, Date.now());
    const core = status.core;
    const isThis = !!core && core.id === d.thisDeviceId;
    const shared = live.shared;
    const sharedEngines = shared.availableEngines.length > 0 ? shared.availableEngines : null;
    const available = (sharedEngines ?? (isThis || !core ? s.detectedEngines : NO_ENGINES)).filter(isOfferedEngine);
    const preferred = s.defaultEngine && available.includes(s.defaultEngine) ? s.defaultEngine : null;
    const engine = preferred ?? (shared.engine && available.includes(shared.engine) ? shared.engine : (available[0] ?? null));
    const localReady = isThis && rt.phase === 'ready';
    return {
      aiEnabled: a.status === 'signedIn' ? deriveAiEnabled(q.data, aiMemory.read(a.user.id)) : null,
      registered: !!core,
      isThisDeviceCore: isThis,
      thisDeviceLinked: !!d.thisDeviceId && d.devices.some((x) => x.id === d.thisDeviceId),
      coreOnline: status.online || localReady,
      engine,
      availableEngines: available,
      queueLength: shared.queueLength,
      memoryEnabled: !!core?.memory_enabled,
      memoryStatus: memoryStatusOf(core, live.shared, status.online || localReady),
      loading: d.loading,
      coreDeviceName: core?.name ?? null,
      lastSeenAt: core?.last_seen_at ?? null,
      agentCatalog: parseAgentCatalog(core?.agent_catalog),
    };
  });

  const invalidate = (...keys: (readonly unknown[])[]) => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: k }))).then(() => undefined);

  // ---- chat ---------------------------------------------------------------------------
  /** Conversation list with the account's 보관소 (notes) always present and first; it is created on first load. */
  const loadConversations = async (): Promise<Conversation[]> => {
    const list = await sdk.chat.listConversations();
    if (list.some((c) => c.kind === 'notes')) return list;
    try {
      return [await sdk.chat.getOrCreateNotesConversation(), ...list];
    } catch {
      return list; // the notes pane is optional: never break the list because of it
    }
  };
  const conversationsQ = queryStore(qk.conversations, loadConversations);
  const conversations: Store<Conversation[]> = derived([conversationsQ], (q) => q.data ?? NO_CONVERSATIONS);

  const chatStores = new Map<string, Store<ChatState>>();
  const chatPageKey = (conversationId: string) => [...qk.chat, 'pc', conversationId] as const;
  /** Per conversation: the moment its message list was widened back to (search jumps to an older message). Kept for the session. */
  const sinceByConversation = new Map<string, string>();
  const loadPage = async (conversationId: string) => {
    const since = sinceByConversation.get(conversationId);
    const page = await (since ? sdk.chat.listMessages(conversationId, { since }) : sdk.chat.listMessages(conversationId, { limit: 100 }));
    const ids = page.messages.filter((m) => m.role === 'agent' && m.surface_ids.length > 0).map((m) => m.id);
    const surfaces = ids.length > 0 ? await sdk.chat.listSurfaces(ids) : [];
    // 보관소 notes keep their files in messages.attachment_transfer_ids: resolve names/sizes while the relay still has them,
    // and from the storage row after that
    const transfers = new Map<string, AttachmentRef>();
    if (page.messages.some((m) => m.attachment_transfer_ids?.length)) {
      for (const t of await sdk.files.listTransfers().catch(() => [])) {
        transfers.set(t.id, { id: t.id, name: t.file_name ?? tr('chat.attachment'), size: t.size, mime: t.mime_type, expiresAt: t.expires_at });
      }
      // a file with a row can be had again, so it never shows as expired
      const rows = await storageRows();
      for (const id of page.messages.flatMap((m) => m.attachment_transfer_ids ?? [])) {
        const row = storageFileOf(id, rows);
        if (row) transfers.set(id, { id, name: row.file_name, size: row.size, mime: row.mime_type });
      }
    }
    return { messages: page.messages, surfaces, transfers };
  };

  // ---- files this PC keeps -------------------------------------------------------------
  /** The storage rows, from the cache while it is fresh; what is cached (if anything) when they cannot be read. */
  const storageRows = (): Promise<StorageFile[]> =>
    qc
      .fetchQuery({ queryKey: qk.storageFiles, queryFn: () => sdk.storage.listFiles(), retry: false, networkMode: 'always' })
      .catch(() => qc.getQueryData<StorageFile[]>(qk.storageFiles) ?? []);

  /** The relay's bytes, kept on this PC (`row`: to keep for good). A failed save does not fail the fetch. */
  async function fetchAndKeep(transferId: string, a: AttachmentRef, row: StorageFile | undefined) {
    if (!relay) throw new Error(tr('chat.downloadFailed'));
    const named = a.name !== tr('chat.attachment');
    const f = await relay.fetchFile(transferId, named ? { name: a.name } : {}); // no ack: the uploader is already acked, other devices ack in their own sweep
    const name = named ? a.name : (row?.file_name ?? f.fileName ?? a.name);
    await copies.save(transferId, name, f.bytes, row?.id).catch(() => undefined);
    return { bytes: f.bytes, name };
  }

  /** One request-and-wait per row: a second one would move the request's time. */
  const restoring = new Map<string, Promise<StorageFile>>();
  function awaitRestore(id: string, gone: string): Promise<StorageFile> {
    let waiting = restoring.get(id);
    if (!waiting) {
      waiting = requestAndWait(id, gone).finally(() => restoring.delete(id));
      restoring.set(id, waiting);
    }
    return waiting;
  }

  /** Asks the other devices for a file the relay no longer has (`gone`) and waits a while for one to send it. */
  async function requestAndWait(id: string, gone: string): Promise<StorageFile> {
    const read = async () => (await sdk.storage.listFiles().catch(() => [] as StorageFile[])).find((f) => f.id === id);
    let row = await read();
    if (row && row.transfer_id !== gone) return row;
    // asking again would only move the request's time
    if (!row?.restore_requested_at) {
      await sdk.storage.requestRestore(id);
      void invalidate(qk.storage);
    }
    for (let waited = 0; waited < RESTORE_WAIT_MS; waited += RESTORE_POLL_MS) {
      await new Promise((r) => setTimeout(r, RESTORE_POLL_MS));
      row = await read();
      if (row && row.transfer_id !== gone) {
        void invalidate(qk.storage);
        return row;
      }
    }
    throw new Error(tr('storage.restoreLater'));
  }

  /** What to tell the user about a failed download. */
  const downloadError = (e: unknown): unknown => {
    const status = (e as { status?: number } | null)?.status;
    // 410 is either "expired" (past the relay's 48 h) or "gone" (every device took it and it was deleted)
    if (status === 410 && (e as { code?: string } | null)?.code === 'expired') return new Error(tr('chat.downloadExpired'));
    if (status === 404 || status === 410) return new Error(tr('chat.fileGone'));
    // any other answer of the relay carries its own English text: say it in the user's words instead
    if (typeof status === 'number') return new Error(tr('chat.downloadFailed'));
    return e;
  };

  /**
   * Files an attachment under `folderId` unless it has a row already. A file sent again has moved to another transfer
   * id, so the row is looked up by both of its ids. `row` is undefined when another device filed it just now and the
   * list does not show it.
   */
  async function fileOnce(file: { transferId: string; name: string; mime: string | null; size: number }, folderId: string | null) {
    const find = async () => storageFileOf(file.transferId, await sdk.storage.listFiles());
    const have = await find();
    if (have) return { row: have, added: false };
    try {
      return { row: await sdk.storage.addFile({ transferId: file.transferId, fileName: file.name, mimeType: file.mime, size: file.size, folderId }), added: true };
    } catch (e) {
      // unique violation: already filed
      if ((e as { cause?: { code?: unknown } } | null)?.cause?.code !== '23505') throw e;
      return { row: await find().catch(() => undefined), added: false };
    }
  }

  // ---- the note-to-self chat's files (amendment A) ---------------------------------------
  const userIdNow = (): string | null => {
    const a = authStore.getSnapshot();
    return a.status === 'signedIn' ? a.user.id : null;
  };
  const savedFolder = {
    get: () => {
      const user = userIdNow();
      return user ? storage.getItem(PERSONAL_FOLDER_KEY + user) : null;
    },
    set: (id: string) => {
      const user = userIdNow();
      if (user) storage.setItem(PERSONAL_FOLDER_KEY + user, id);
    },
  };
  const folderNames = {
    get current() {
      return tr('storage.personalFolder');
    },
    all: LANGS.map((lng) => tr('storage.personalFolder', { lng })),
  };
  const personalNotes = createPersonalNotes({
    names: folderNames,
    saved: savedFolder,
    listFolders: () => sdk.storage.listFolders(),
    async createFolder(name) {
      const folder = await sdk.storage.createFolder(name, null);
      await invalidate(qk.storage);
      return folder;
    },
    listFiles: () => sdk.storage.listFiles(),
    async addFile(input) {
      const row = await sdk.storage.addFile(input);
      await copies.hold(row.id, input.transferId);
      await invalidate(qk.storage);
      return row;
    },
    async deleteFile(id) {
      await sdk.storage.deleteFile(id);
      await invalidate(qk.storage);
    },
    hasCopy: (id) => copies.has(id),
    async removeAttachment(messageId, transferId) {
      await sdk.chat.removeAttachment(messageId, transferId);
      await invalidate([...qk.chat, 'pc']);
    },
  });
  personal = personalNotes;

  /** Every message of the note-to-self chat, all pages. Rejects when they cannot be read. */
  async function noteMessages(): Promise<Message[]> {
    const list = await qc.fetchQuery({ queryKey: qk.conversations, queryFn: loadConversations });
    const notes = list.find((c) => c.kind === 'notes');
    if (!notes) throw new Error('no notes conversation');
    const all: Message[] = [];
    let before: string | null = null;
    do {
      const page: { messages: Message[]; nextCursor: string | null } = await sdk.chat.listMessages(notes.id, { limit: NOTE_PAGE, ...(before ? { before } : {}) });
      all.push(...page.messages);
      before = page.nextCursor;
    } while (before);
    return all;
  }
  const asChatMessages = (messages: readonly Message[], ref: (id: string) => AttachmentRef): ChatMessage[] =>
    messages.map((m) => ({ id: m.id, attachments: (m.attachment_transfer_ids ?? []).map(ref) }) as ChatMessage);
  const bareRef = (id: string): AttachmentRef => ({ id, name: tr('chat.attachment'), size: 0, mime: null });

  let catchingUp = false;
  /** Files the note attachments this PC holds that have no row, once per account; a failed run is tried again. */
  async function catchUpPersonalNotes(): Promise<void> {
    if (caughtUp || catchingUp) return;
    catchingUp = true;
    const user = userIdNow();
    try {
      const messages = await noteMessages();
      const rows = await sdk.storage.listFiles();
      // the relay may have forgotten the file: its name and size are those of the copy here
      const held: AttachmentRef[] = [];
      for (const id of new Set(messages.flatMap((m) => m.attachment_transfer_ids ?? []))) {
        if (storageFileOf(id, rows) || !(await copies.has(id))) continue;
        // one copy that cannot be read does not hold back the others
        const copy = await nativeRaw.readAttachment(id).catch(() => null);
        if (!copy) continue;
        const mime = imageMime(copy.name, null);
        held.push({ id, name: copy.name, size: copy.bytes.length, mime: mime === 'application/octet-stream' ? null : mime });
      }
      if (userIdNow() !== user) return;
      if (held.length > 0) await personalNotes.catchUp([{ attachments: held } as ChatMessage]);
      if (userIdNow() === user) caughtUp = held.length === 0 || !personalNotes.due();
    } catch {
      /* tried again on the next connection */
    } finally {
      catchingUp = false;
    }
  }

  /** Whether the message is known to be in an agent chat, whose files are not the note-to-self chat's. */
  const inAgentChat = (messageId: string): boolean =>
    qc.getQueriesData<{ messages: Message[] }>({ queryKey: [...qk.chat, 'pc'] }).some(([key, page]) => {
      if (!page?.messages.some((m) => m.id === messageId)) return false;
      const kind = qc.getQueryData<Conversation[]>(qk.conversations)?.find((c) => c.id === key[key.length - 1])?.kind;
      return kind !== undefined && kind !== 'notes';
    });

  /** The note lost these files: their rows in the personal folder go too. */
  async function noteFilesDeleted(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await personalNotes.chatDeleted(ids.map(bareRef));
    await invalidate(qk.storage);
  }

  function messagesStore(conversationId: string): Store<ChatState> {
    const hit = chatStores.get(conversationId);
    if (hit) return hit;
    const pageQ = queryStore(chatPageKey(conversationId), () => loadPage(conversationId));
    const jobsQ = queryStore(qk.jobsFor(conversationId), () => sdk.jobs.listRecent(conversationId));
    const store = derived([pageQ, jobsQ, liveStore, coreStore, authStore], (page, jobs, live, core, auth): ChatState => {
      const runs: Record<string, (typeof live.runs)[string]> = {};
      const order: string[] = [];
      for (const id of live.order) {
        const run = live.runs[id];
        if (run && runBelongsTo(run, conversationId)) {
          runs[id] = run;
          order.push(id);
        }
      }
      const jobList = jobs.data ?? [];
      const items = buildChatItems({
        messages: page.data?.messages ?? [],
        surfaceRows: page.data?.surfaces ?? [],
        runs,
        runOrder: order,
        jobs: jobList,
      });
      const userId = auth.status === 'signedIn' ? auth.user.id : '';
      const messages = toChatMessages(items, page.data?.messages ?? [], conversationId, userId, nowIso, page.data?.transfers);
      const queue = deriveQueueState(jobList, core.coreOnline);
      return {
        messages,
        streaming: messages.some((m) => m.status === 'streaming') || queue.running > 0,
        queued: queue.queued,
        loading: page.loading,
      };
    });
    chatStores.set(conversationId, store);
    return store;
  }

  const attachmentIds = (
    files: readonly File[] | undefined,
    onProgress?: SendInput['onUploadProgress'],
    retain = false,
    keepLocal = false,
    signal?: AbortSignal,
  ): Promise<string[]> =>
    uploadAttachments(
      files,
      async (f, index) => {
        const sent = await sdk.files.send({
          data: f,
          fileName: f.name,
          ...(f.type ? { mimeType: f.type } : {}),
          ...(retain ? { retain: true } : {}),
          ...(onProgress ? { onProgress: (sent: number, total: number) => onProgress({ index, sent, total }) } : {}),
          ...(signal ? { signal } : {}),
        });
        // cancelled just as the last bytes landed: the upload "succeeded", so take the blob back
        if (signal?.aborted) {
          await relay?.deleteFile(sent.transferId).catch(() => undefined);
          throw new Error('upload cancelled');
        }
        return sent;
      },
      keepLocal ? nativeRaw : null,
    );

  let ensuringConversation: Promise<Conversation> | null = null;
  const chat: TarryClient['chat'] = {
    conversations,
    messages: messagesStore,
    async createConversation(title) {
      const c = await sdk.chat.createConversation(title ?? null);
      await invalidate(qk.conversations);
      return c;
    },
    ensureConversation(preferId) {
      // one in flight at a time: remounts / strict-mode effects must not create several empty conversations
      ensuringConversation ??= (async () => {
        const list = await qc.fetchQuery({ queryKey: qk.conversations, queryFn: loadConversations, staleTime: 0 });
        // never fall back to 보관소 (notes): the newest *chat* conversation, else a new one
        const found = (preferId ? list.find((c) => c.id === preferId) : undefined) ?? list.find((c) => c.kind !== 'notes');
        if (found) return found;
        const c = await sdk.chat.createConversation(null);
        await invalidate(qk.conversations);
        return c;
      })().finally(() => {
        ensuringConversation = null;
      });
      return ensuringConversation;
    },
    async deleteConversation(id) {
      if (qc.getQueryData<Conversation[]>(qk.conversations)?.find((c) => c.id === id)?.kind === 'notes') {
        throw new Error(tr('live.notesNoDelete'));
      }
      await sdk.chat.deleteConversation(id);
      chatStores.delete(id);
      await invalidate(qk.chat);
    },
    async deleteBefore(before) {
      // messages only: the dialog promises that storage keeps its files
      const n = await sdk.chat.deleteMessagesBetween({ from: new Date(0), to: before });
      await invalidate(qk.chat);
      return n;
    },
    async send(conversationId, input) {
      const isNotes = qc.getQueryData<Conversation[]>(qk.conversations)?.find((c) => c.id === conversationId)?.kind === 'notes';
      const user = userIdNow();
      // the relay keeps a file 48 hours, so the copy every upload leaves on this PC is the original
      const uploaded = await attachmentIds(input.attachments, input.onUploadProgress, isNotes, true);
      const transferIds = [...(input.uploaded ?? []).map((a) => a.id), ...uploaded];
      if (isNotes) {
        // 보관소: just store the note (no job, no engine); the agent never answers here
        await sdk.chat.sendNote({ conversationId, text: input.text, ...(transferIds.length > 0 ? { attachmentTransferIds: transferIds } : {}) });
        // not awaited: the note is sent whether or not its files can be filed. Not under another account.
        if (userIdNow() === user) {
          void personalNotes
            .fileAttachments([
              ...(input.uploaded ?? []),
              ...(input.attachments ?? []).map((file, i) => ({ id: uploaded[i]!, name: file.name, size: file.size, mime: file.type || null })),
            ])
            .then(() => invalidate(qk.storage));
        }
        await invalidate([...qk.chat, 'pc', conversationId], qk.conversations);
        return;
      }
      await sdk.chat.sendMessage({
        conversationId,
        text: input.text,
        ...(input.engine ? { engine: input.engine } : {}),
        ...(transferIds.length > 0 ? { attachmentTransferIds: transferIds } : {}),
        ...(input.replyToId ? { replyToMessageId: input.replyToId } : {}),
        ...(input.openNoteId ? { openNoteId: input.openNoteId } : {}),
      });
      await invalidate([...qk.chat, 'pc', conversationId], qk.jobs);
    },
    async uploadAttachment(conversationId, file, onProgress, signal) {
      const isNotes = qc.getQueryData<Conversation[]>(qk.conversations)?.find((c) => c.id === conversationId)?.kind === 'notes';
      // same rules as a send: 보관소 files stay on the relay, and every upload is also kept on this PC
      const [id] = await attachmentIds([file], onProgress ? (p) => onProgress(p.sent, p.total) : undefined, isNotes, true, signal);
      return { id: id!, name: file.name, size: file.size, mime: file.type || null };
    },
    async discardAttachment(a) {
      await relay?.deleteFile(a.id).catch(() => undefined);
    },
    async fetchAttachment(a, options) {
      // the copy kept on this PC first: the relay deletes files once every device has them, or after 48 hours
      const local = await nativeRaw.readAttachment(a.id).catch(() => null);
      if (local) {
        const known = storageFileOf(a.id, qc.getQueryData<StorageFile[]>(qk.storageFiles) ?? []);
        if (known) await copies.hold(known.id, a.id);
        return local;
      }
      const row = storageFileOf(a.id, await storageRows());
      const current = row?.transfer_id ?? a.id;
      if (row) {
        const heldId = await copies.heldId(row);
        const held = heldId ? await nativeRaw.readAttachment(heldId).catch(() => null) : null;
        if (heldId && held) {
          await copies.keep(heldId);
          // sent again since: keep it under the row's id too
          if (heldId !== current) await copies.save(current, held.name, held.bytes, row.id).catch(() => undefined);
          return held;
        }
      }
      try {
        return await fetchAndKeep(current, a, row);
      } catch (e) {
        const status = (e as { status?: number } | null)?.status;
        if (!options?.restore || !row || (status !== 404 && status !== 410)) throw downloadError(e);
        const back = await awaitRestore(row.id, current);
        try {
          return await fetchAndKeep(back.transfer_id, a, back);
        } catch (again) {
          throw downloadError(again);
        }
      }
    },
    async deleteAttachment(messageId, a) {
      // a 저장소 entry on the same transfer keeps the file; not knowing fails the delete rather than risk it
      if (relay && !(await sdk.storage.isFileStored(a.id))) {
        try {
          await relay.deleteFile(a.id);
        } catch (e) {
          // already gone (expired, or deleted at upload by the old relay): only the note needs fixing
          const status = (e as { status?: number } | null)?.status;
          if (status !== 404 && status !== 410) throw e;
        }
      }
      const agentChat = inAgentChat(messageId);
      await sdk.chat.removeAttachment(messageId, a.id);
      if (!agentChat) await noteFilesDeleted([a.id]);
      await invalidate([...qk.chat, 'pc']);
    },
    async hideAttachment(messageId, a) {
      // the storage entry first: if taking the file out of the note fails, it is still in both places, never in neither
      await fileOnce({ transferId: a.id, name: a.name, mime: a.mime, size: a.size }, null);
      await sdk.chat.removeAttachment(messageId, a.id);
      await invalidate(qk.storage);
      await invalidate([...qk.chat, 'pc']);
    },
    async search(keyword) {
      const rows = await sdk.chat.searchMessages(keyword);
      const hits: SearchHit[] = [];
      for (const m of rows) {
        if (m.conversation_id) hits.push({ messageId: m.id, conversationId: m.conversation_id, role: m.role === 'user' ? 'user' : 'agent', text: m.content ?? '', createdAt: m.created_at });
      }
      return hits;
    },
    async revealMessage(conversationId, createdAt) {
      const key = chatPageKey(conversationId);
      const loaded = qc.getQueryData<{ messages: Message[] }>(key)?.messages[0];
      // already inside the loaded range
      if (loaded && Date.parse(loaded.created_at) <= Date.parse(createdAt)) return;
      const have = sinceByConversation.get(conversationId);
      if (!have || Date.parse(createdAt) < Date.parse(have)) sinceByConversation.set(conversationId, createdAt);
      await qc.fetchQuery({ queryKey: key, queryFn: () => loadPage(conversationId), staleTime: 0 });
    },
    async editMessage(id, text) {
      const key = [...qk.chat, 'pc'];
      type Page = { messages: Message[] };
      const snapshots = qc.getQueriesData<Page>({ queryKey: key });
      const trimmed = text.trim();
      qc.setQueriesData<Page>({ queryKey: key }, (old) =>
        old ? { ...old, messages: old.messages.map((m) => (m.id === id ? { ...m, content: trimmed, edited_at: new Date().toISOString() } : m)) } : old,
      );
      try {
        const row = await sdk.chat.editMessage(id, text);
        qc.setQueriesData<Page>({ queryKey: key }, (old) => (old ? { ...old, messages: old.messages.map((m) => (m.id === id ? { ...m, ...row } : m)) } : old));
      } catch (e) {
        for (const [k, data] of snapshots) qc.setQueryData(k, data);
        throw e;
      }
    },
    async deleteMessage(id) {
      const key = [...qk.chat, 'pc'];
      type Page = { messages: Message[] };
      const snapshots = qc.getQueriesData<Page>({ queryKey: key });
      const fileIds = snapshots.flatMap(([, d]) => d?.messages.find((m) => m.id === id)?.attachment_transfer_ids ?? []);
      const agentChat = inAgentChat(id);
      qc.setQueriesData<Page>({ queryKey: key }, (old) => (old ? { ...old, messages: old.messages.filter((m) => m.id !== id) } : old));
      try {
        await sdk.chat.deleteMessage(id);
      } catch (e) {
        for (const [k, data] of snapshots) qc.setQueryData(k, data);
        throw e;
      }
      // before the relay cleanup below, which keeps what still has a row
      if (!agentChat) await noteFilesDeleted(fileIds);
      // The row is gone for good, so only now are the relay copies cleaned up. A file that also has a storage entry
      // is left for the rest of its 48 hours, for devices that do not have it yet. Cleanup is best effort: the note is already deleted and the relay's
      // hourly cleanup of unreferenced files removes anything left over.
      try {
        if (relay && fileIds.length > 0) {
          for (const fileId of fileIds) {
            if (await sdk.storage.isFileStored(fileId)) continue;
            try {
              await relay.deleteFile(fileId);
            } catch (e) {
              const status = (e as { status?: number } | null)?.status;
              if (status !== 404 && status !== 410) throw e; // already gone is fine
            }
          }
        }
      } catch {
        // see above
      }
      await invalidate([...qk.chat, 'pc']);
    },
    async cancel() {
      // The runtime has no cancel control yet (only switch_engine / reload_config / shutdown).
    },
  };

  // ---- todos / reminders --------------------------------------------------------------
  const todosQ = queryStore(qk.todoList, () => sdk.todos.list());
  const todoCatsQ = queryStore(qk.todoCategories, () => sdk.todos.listCategories());
  const todos: TarryClient['todos'] = {
    ...derived([todosQ, todoCatsQ], (t, c): TodosState => ({ todos: t.data ?? [], categories: c.data ?? [], loading: t.loading || c.loading })),
    async create(draft) {
      const res = await sdk.todos.create({
        title: draft.title,
        categoryId: draft.categoryId,
        dueAt: draft.dueAt,
        memo: draft.memo,
        reminders: draft.reminderOffsets ?? 'default',
      });
      await invalidate(qk.todos, qk.reminders);
      const plan = res.reminders?.plan;
      return { todo: res.todo, skippedReminders: plan?.skipped.length ?? 0, remainingText: res.reminders?.confirmation ?? plan?.remainingText ?? null };
    },
    async update(id, patch) {
      await sdk.todos.update(id, patch);
      await invalidate(qk.todos);
    },
    async setDone(id, done) {
      await sdk.todos.setDone(id, done);
      await invalidate(qk.todos);
    },
    async remove(id) {
      await sdk.todos.delete(id);
      await invalidate(qk.todos, qk.reminders);
    },
    async createCategory(name) {
      const c = await sdk.todos.createCategory(name);
      await invalidate(qk.todos);
      return c;
    },
    async renameCategory(id, name) {
      await sdk.todos.updateCategory(id, { name });
      await invalidate(qk.todos);
    },
    async reorderCategories(ids) {
      // shown at once: the rows move on the click, not after the server answered
      const before = qc.getQueryData<TodosState['categories']>(qk.todoCategories);
      const at = new Map(ids.map((id, i) => [id, i]));
      if (before) qc.setQueryData(qk.todoCategories, [...before].sort((a, b) => (at.get(a.id) ?? ids.length) - (at.get(b.id) ?? ids.length)));
      try {
        await sdk.todos.reorderCategories(ids);
      } catch (e) {
        if (before) qc.setQueryData(qk.todoCategories, before);
        throw e;
      } finally {
        await invalidate(qk.todoCategories);
      }
    },
    async removeCategory(id) {
      await sdk.todos.deleteCategory(id);
      await invalidate(qk.todos);
    },
    async reorder(ids) {
      // shown at once: the rows move on the drop, not after the server answered
      const before = qc.getQueryData<Todo[]>(qk.todoList);
      if (before) qc.setQueryData(qk.todoList, withReorder(before, ids));
      try {
        await sdk.todos.reorder(ids);
      } catch (e) {
        if (before) qc.setQueryData(qk.todoList, before);
        throw e;
      } finally {
        await invalidate(qk.todos);
      }
    },
  };

  const allRemindersQ = queryStore([...qk.reminders, 'all'], async (): Promise<Reminder[]> => {
    const { data, error } = await sdk.supabase.from('reminders').select('*').order('created_at', { ascending: true });
    if (error) throw error;
    return (data ?? []) as unknown as Reminder[];
  });
  const defaultsQ = queryStore(qk.reminderDefaults, () => sdk.reminders.getDefaults());
  const FALLBACK_DEFAULTS: ReminderDefaults = { user_id: '', offsets_min: [120], updated_at: new Date(0).toISOString() };
  const reminders: TarryClient['reminders'] = {
    ...derived([allRemindersQ, defaultsQ], (r, d): RemindersState => ({ reminders: r.data ?? [], defaults: d.data ?? FALLBACK_DEFAULTS })),
    async setForTarget(type, id, offsets) {
      let targetAt: string | null = null;
      if (type === 'todo') targetAt = (await sdk.todos.get(id))?.due_at ?? null;
      else targetAt = (await sdk.calendar.get(id))?.start_at ?? null;
      await sdk.reminders.clear(type, id);
      if (targetAt && offsets.length > 0) await sdk.reminders.createFor({ type, id, targetAt }, offsets);
      await invalidate(qk.reminders);
    },
    async setDefaults(offsets) {
      await sdk.reminders.setDefaults(offsets);
      await invalidate(qk.reminderDefaults);
    },
  };

  // ---- bookmarks ----------------------------------------------------------------------
  const bookmarksQ = queryStore(qk.bookmarkList, () => sdk.bookmarks.list());
  const bookmarkCatsQ = queryStore(qk.bookmarkCategories, () => sdk.bookmarks.listCategories());
  const bookmarks: TarryClient['bookmarks'] = {
    ...derived([bookmarksQ, bookmarkCatsQ], (b, c): BookmarksState => ({ bookmarks: b.data ?? [], categories: c.data ?? [], loading: b.loading || c.loading })),
    async create(url) {
      const b = await sdk.bookmarks.create({ url });
      await invalidate(qk.bookmarks);
      // title and picture arrive later: the row is saved and shown without waiting for the page
      void sdk.bookmarks
        .fillPreview(b)
        .catch(() => undefined)
        .then(() => invalidate(qk.bookmarks));
      return b;
    },
    async setRead(id, isRead) {
      await sdk.bookmarks.setRead(id, isRead);
      await invalidate(qk.bookmarks);
    },
    async move(id, categoryId) {
      await sdk.bookmarks.move(id, categoryId);
      await invalidate(qk.bookmarks);
    },
    async remove(id) {
      await sdk.bookmarks.delete(id);
      await invalidate(qk.bookmarks);
    },
    async createCategory(name) {
      const c = await sdk.bookmarks.createCategory(name);
      await invalidate(qk.bookmarks);
      return c;
    },
    async renameCategory(id, name) {
      await sdk.bookmarks.renameCategory(id, name);
      await invalidate(qk.bookmarks);
    },
    async mergeCategories(fromId, intoId) {
      await sdk.bookmarks.mergeCategories(fromId, intoId);
      await invalidate(qk.bookmarks);
    },
    async removeCategory(id) {
      await sdk.bookmarks.deleteCategory(id);
      await invalidate(qk.bookmarks);
    },
  };

  // ---- 저장소 (storage) ---------------------------------------------------------------
  const storageFoldersQ = queryStore(qk.storageFolders, () => sdk.storage.listFolders());
  const storageFilesQ = queryStore(qk.storageFiles, () => sdk.storage.listFiles());
  const storageState = derived([storageFoldersQ, storageFilesQ, authStore, copies.version], (f, l): StorageState => {
    const files = l.data ?? [];
    const personalFolderId = personalFolderOf(f.data ?? [], folderNames.all, savedFolder.get())?.id ?? null;
    return { folders: f.data ?? [], files, personalFolderId, fetching: files.filter((x) => x.restore_requested_at && !copies.knows(x.id)).map((x) => x.id), loading: f.loading || l.loading };
  });
  const storageApi: TarryClient['storage'] = {
    ...storageState,
    async createFolder(name, parentId) {
      const f = await sdk.storage.createFolder(name, parentId);
      await invalidate(qk.storage);
      return f;
    },
    async renameFolder(id, name) {
      await sdk.storage.renameFolder(id, name);
      await invalidate(qk.storage);
    },
    async deleteFolder(id) {
      await sdk.storage.deleteFolder(id);
      await invalidate(qk.storage);
    },
    async upload(file, folderId, onProgress, signal) {
      // on the relay for the other devices and on this PC for good
      const [transferId] = await attachmentIds([file], onProgress ? ({ sent, total }) => onProgress({ sent, total }) : undefined, true, true, signal);
      if (!transferId) throw new Error(tr('common.genericError'));
      try {
        // cancelled while the copy on this PC was being written: file nothing (the catch takes the blob back)
        if (signal?.aborted) throw new Error('upload cancelled');
        const row = await sdk.storage.addFile({ transferId, fileName: file.name, mimeType: file.type || null, size: file.size, folderId });
        await copies.hold(row.id, transferId);
        await invalidate(qk.storage);
        return row;
      } catch (e) {
        // Drop the blob only when no entry holds it: the row may have been saved and only the reply lost. Unsure
        // means keep; the relay's hourly cleanup removes what nothing refers to.
        const stored = await sdk.storage.isFileStored(transferId).catch(() => true);
        if (!stored) await relay?.deleteFile(transferId).catch(() => undefined);
        throw e;
      }
    },
    async addExisting(file, folderId) {
      const filed = await fileOnce(file, folderId);
      if (!filed.row) throw new Error(tr('common.genericError'));
      // filed before: the user asked for it to be in this folder
      const row = !filed.added && filed.row.folder_id !== folderId ? await sdk.storage.moveFile(filed.row.id, folderId) : filed.row;
      await invalidate(qk.storage);
      return row;
    },
    async moveFile(id, folderId) {
      await sdk.storage.moveFile(id, folderId);
      await invalidate(qk.storage);
    },
    async renameFile(id, name) {
      await sdk.storage.renameFile(id, name);
      await invalidate(qk.storage);
    },
    async deleteFile(id) {
      // looked up before it goes: its ids say which note holds it
      const row = (await sdk.storage.listFiles()).find((f) => f.id === id);
      // off its note first: a dead attachment would be filed again by a PC with a copy, and a note that still names
      // the transfer keeps the relay's blob. A note that cannot be read or changed fails the delete.
      if (row && !(await personalNotes.storageDeleted(row, asChatMessages(await noteMessages(), bareRef)))) {
        await invalidate([...qk.chat, 'pc']);
        throw new Error(tr('common.genericError'));
      }
      await sdk.storage.deleteFile(id);
      await invalidate(qk.storage, [...qk.chat, 'pc']);
    },
    ensurePersonalFolder: () => personalNotes.folder().catch(() => null),
  };

  // ---- 메모장 (notepad) ---------------------------------------------------------------
  const notepadListQ = queryStore(qk.notepadList, () => sdk.notepad.list());
  const notepadApi: TarryClient['notepad'] = {
    ...derived([notepadListQ], (l): NotepadState => ({ notes: l.data ?? NO_NOTES, loading: l.loading })),
    note(id) {
      const q = queryStore(qk.notepadNote(id), () => sdk.notepad.get(id));
      return derived([q], (n): NotepadNoteState => ({ note: n.data, loading: n.loading }));
    },
    async create(content) {
      const note = await sdk.notepad.create(content);
      // the editor opens it right away: seed its cache so it does not wait for a fetch
      qc.setQueryData(qk.notepadNote(note.id), note);
      await invalidate(qk.notepadList);
      return note;
    },
    async update(id, content) {
      const note = await sdk.notepad.update(id, content);
      // our own echo: the open note keeps its text and the list re-sorts, without refetching the content
      qc.setQueryData(qk.notepadNote(id), note);
      await invalidate(qk.notepadList);
      return note;
    },
    async remove(id) {
      await sdk.notepad.remove(id);
      qc.removeQueries({ queryKey: qk.notepadNote(id) });
      await invalidate(qk.notepadList);
    },
  };

  // ---- calendar -----------------------------------------------------------------------
  const calendarRange = () => {
    const from = new Date();
    from.setMonth(from.getMonth() - 3, 1);
    from.setHours(0, 0, 0, 0);
    const to = new Date();
    to.setMonth(to.getMonth() + 13, 1);
    to.setHours(0, 0, 0, 0);
    return { from: from.toISOString(), to: to.toISOString() };
  };
  const eventsQ = queryStore([...qk.calendar, 'pc-window'], () => sdk.calendar.list(calendarRange()));
  const googleQ = queryStore(qk.google, () => sdk.calendar.googleStatus());
  const calendarsQ = queryStore(qk.calendars, () => sdk.calendar.calendars());
  // calendar toggles flip the cached list first so the views react on the same frame; returns the undo
  const patchCalendar = (calendarId: string, patch: Partial<GoogleCalendar>) => {
    const prev = qc.getQueryData<GoogleCalendar[]>(qk.calendars);
    if (prev) qc.setQueryData<GoogleCalendar[]>(qk.calendars, prev.map((c) => (c.calendar_id === calendarId ? { ...c, ...patch } : c)));
    return () => {
      if (prev) qc.setQueryData(qk.calendars, prev);
    };
  };
  const calendar: TarryClient['calendar'] = {
    ...derived([eventsQ, googleQ, calendarsQ], (e, g, cs): CalendarState => ({
      events: e.data ?? [],
      googleConnected: g.data?.connected ?? false,
      googleEmail: g.data?.account?.google_email ?? null,
      calendars: cs.data ?? [],
      canListCalendars: g.data?.canListCalendars ?? true,
      loading: e.loading,
    })),
    async setCalendarSelected(calendarId, selected) {
      const undo = patchCalendar(calendarId, { selected });
      try {
        await sdk.calendar.setCalendarSelected(calendarId, selected);
      } catch (e) {
        undo();
        throw e;
      }
      await invalidate(qk.calendar, qk.reminders);
    },
    async setCalendarHidden(calendarId, hidden) {
      const undo = patchCalendar(calendarId, { hidden });
      try {
        await sdk.calendar.setCalendarHidden(calendarId, hidden);
      } catch (e) {
        undo();
        throw e;
      }
    },
    async syncNow() {
      await sdk.calendar.syncNow();
      await invalidate(qk.calendar, qk.reminders);
    },
    async connectGoogle() {
      // tarry:// is registered by the deep-link plugin; the edge function redirects there after consent.
      // a reconnect (e.g. to grant the calendar-list permission) is already "connected": wait for a NEW connection
      const before = await sdk.calendar.googleStatus().catch(() => null);
      const prevConnectedAt = before?.connected ? (before.account?.connected_at ?? null) : null;
      const url = await sdk.calendar.startGoogleOAuth('tarry://google-oauth');
      await nativeRaw.openExternal(url);
      // the consent happens in the browser: poll until the connection shows up (or give up after 3 minutes)
      const until = Date.now() + 180_000;
      while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, 3_000));
        await qc.invalidateQueries({ queryKey: qk.google });
        const s = await sdk.calendar.googleStatus().catch(() => null);
        if (s?.connected && (prevConnectedAt === null || s.account?.connected_at !== prevConnectedAt)) {
          await invalidate(qk.calendar, qk.google);
          return;
        }
      }
      throw new Error(tr('live.googleIncomplete'));
    },
    async create(draft) {
      const res = await sdk.calendar.create({
        title: draft.title,
        startAt: draft.startAt,
        endAt: draft.endAt,
        allDay: draft.allDay,
        description: draft.description ?? null,
        location: draft.location ?? null,
        calendarId: draft.calendarId,
      });
      await invalidate(qk.calendar, qk.reminders);
      return res.event;
    },
    async update(id, patch) {
      await sdk.calendar.update(id, patch);
      await invalidate(qk.calendar);
    },
    async remove(id) {
      await sdk.calendar.delete(id);
      await invalidate(qk.calendar, qk.reminders);
    },
  };

  // ---- profile / subscription ---------------------------------------------------------
  const profileQ = queryStore(qk.profile, () => sdk.profile.get());
  const profile: TarryClient['profile'] = {
    ...derived([profileQ, authStore], (p, a): ProfileState | null => {
      const agent: AgentProfile | undefined = p.data;
      if (!agent) return null;
      return { agent: presetOnlyAgent(agent), email: a.status === 'signedIn' ? a.user.email : null, displayName: a.status === 'signedIn' ? a.user.displayName : null };
    }),
    async setAgentName(name) {
      await sdk.profile.setName(name.trim() || defaultAgentName());
      await invalidate(qk.profile);
    },
    async setPreset(presetId) {
      await sdk.profile.setPreset(presetId as Parameters<Sdk['profile']['setPreset']>[0]);
      await invalidate(qk.profile);
    },
    async setDisplayName(name) {
      const { error } = await sdk.supabase.auth.updateUser({ data: { display_name: name.trim() } });
      if (error) throw error;
    },
  };

  const subscriptionQ = queryStore(qk.subscription, () => sdk.subscription.getStatus());
  const subscription: TarryClient['subscription'] = derived([subscriptionQ, authStore], (q, a): Subscription | null => {
    if (!q.data) return null;
    if (q.data.subscription) return q.data.subscription;
    // no row yet (dev / pre-billing): entitled, like the server
    const uid = a.status === 'signedIn' ? a.user.id : '';
    const t = new Date(0).toISOString();
    return { user_id: uid, plan: 'monthly', status: 'active', store: null, expires_at: null, created_at: t, updated_at: t } as Subscription;
  });

  // ---- wiki (기억) ----------------------------------------------------------------------
  const wiki: TarryClient['wiki'] = {
    graph: () => sdk.wiki.graph(),
    page: (id) => sdk.wiki.page(id),
    search: (query) => sdk.wiki.search(query, { limit: 50 }),
    forget: (id) => sdk.wiki.forget(id),
  };

  // ---- settings -----------------------------------------------------------------------
  const settingsPort: TarryClient['settings'] = {
    ...derived([settings], (s): SettingsState => ({ workspaceFolders: s.workspaceFolders, autoStartOnLogin: s.autoStartOnLogin, allowWrites: s.allowWrites, engineOptions: s.engineOptions ?? {} })),
    async addWorkspaceFolder(path) {
      const p = path.trim().replace(/[\\/]+$/, '') || path.trim();
      if (!p) return;
      const cur = settings.getSnapshot().workspaceFolders;
      if (cur.includes(p)) return;
      settings.patch({ workspaceFolders: [...cur, p] });
      await runtime.reloadConfig().catch(() => undefined);
    },
    async removeWorkspaceFolder(path) {
      settings.patch({ workspaceFolders: settings.getSnapshot().workspaceFolders.filter((f) => f !== path) });
      await runtime.reloadConfig().catch(() => undefined);
    },
    async setAutoStart(enabled) {
      settings.patch({ autoStartOnLogin: enabled });
    },
    setAllowWrites: createAllowWritesSetter(settings, runtime),
    setEngineOption: createEngineOptionSetter(settings, runtime),
  };

  // ---- skills and MCP: the runtime owns the registry, every call is a control command ----
  const catalogPort = createCatalogPort(runtime);
  const gmailPort = createGmailPort(runtime, (url) => nativeRaw.openExternal(url));

  // ---- auth / core / devices ports ----------------------------------------------------
  // only the newest provider sign-in may complete (its PKCE proof lives in memory); an older wait ends as cancelled
  const signInWithProviderImpl = createProviderSignIn<OAuthProvider>({
    startOAuth: (provider, o) => sdk.auth.startOAuth(provider, o),
    openExternal: (url) => nativeRaw.openExternal(url),
    subscribe: (cb) => nativeRaw.onNewDeepLink(cb),
    mapError: (e) => {
      if (e instanceof OAuthTimeoutError) return new Error(tr('live.oauthIncomplete'));
      if (e instanceof TarryError) return e.code === 'oauth_cancelled' ? 'cancelled' : new Error(describeError(e, currentLanguage()));
      return e instanceof Error ? e : new Error(String(e));
    },
  });
  const auth: TarryClient['auth'] = {
    ...authStore,
    async signInWithPassword(email, password) {
      await sdk.auth.signInWithPassword(email, password);
    },
    async signUp(email, password) {
      const r = await sdk.auth.signUp(email, password);
      return { needsEmailConfirmation: r.needsEmailConfirmation };
    },
    async requestOtp(email) {
      await sdk.auth.sendEmailOtp(email, { createUser: false });
    },
    async verifyOtp(email, code) {
      try {
        await sdk.auth.verifyEmailOtp(email, code, 'email');
      } catch (e) {
        // the code from a sign-up confirmation mail is of type `signup`
        await sdk.auth.verifyEmailOtp(email, code, 'signup').catch(() => {
          throw e;
        });
      }
    },
    signInWithProvider: signInWithProviderImpl,
    async signOut() {
      if (coreStore.getSnapshot().isThisDeviceCore) await turnOffAiBeforeSignOut();
      await runtime.stop().catch(() => undefined);
      services.stop().catch(() => undefined);
      await sdk.auth.signOut();
    },
    async reauthenticate(_password, code) {
      await sdk.auth.completeReauth({ code });
    },
    async deleteAccount() {
      const userId = petUser();
      // detached: the devices go with the account, and that must not sign out before the Gmail key is revoked
      await registration.detached(async () => {
        const { error } = await sdk.supabase.functions.invoke('delete-account', { body: { confirm: true } });
        if (error) throw error;
      });
      // The Gmail key lives only on this PC, so the server deletion cannot reach it: revoke it at Google and
      // delete the sealed file here, before the runtime stops. Best effort; not connected is a no-op.
      await gmailPort.disconnect().catch(() => undefined);
      await leaveThisPc();
      // after the sign-out, so that nothing makes a new record in its place
      if (userId) await petKeeper.forget(userId).catch(() => undefined);
    },
  };

  /**
   * Signing out the PC that runs AI turns AI off, as the Settings switch does. Best effort: a server that refuses or
   * does not answer in time never holds up the sign-out.
   */
  async function turnOffAiBeforeSignOut(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      aiSwitch.turnOff({ signingOut: true }).catch(() => undefined),
      new Promise<void>((resolve) => (timer = setTimeout(resolve, SIGN_OUT_TURN_OFF_MS))),
    ]);
    clearTimeout(timer);
    // also when the server did not say yes: nothing of this account keeps running here. Not awaited, so a stop that
    // does not answer cannot add to the wait; it never rejects.
    void runtime.stopMemory();
  }

  /** Stops what runs for this account on this PC and ends the local login. */
  async function leaveThisPc(): Promise<void> {
    await runtime.stop().catch(() => undefined);
    await services.stop().catch(() => undefined);
    await sdk.supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }

  // the intent-tracking controller, so that auto start stays out while AI is being switched off
  const aiSwitch = createAiSwitch({
    deviceId: () => deviceId.getSnapshot(),
    async setCore(id, on) {
      try {
        const device = await sdk.devices.setCore(id, on);
        qc.setQueryData<Device[]>([...qk.deviceList, false], (list) => list?.map((d) => (d.id === device.id ? device : d)));
      } catch (e) {
        // same code for the screen to branch on, with a message a person can read
        throw e instanceof TarryError ? new TarryError(e.code, describeError(e, currentLanguage()), e) : e;
      } finally {
        await invalidate(qk.devices);
      }
    },
    startRuntime: () => runtimeControllerWithIntent.start(),
    stopRuntime: () => runtimeControllerWithIntent.stop(),
    runtimeRunning: () => {
      const phase = runtime.getSnapshot().phase;
      return phase === 'starting' || phase === 'ready';
    },
  });

  const core: TarryClient['core'] = {
    ...coreStore,
    turnOnAi: () => aiSwitch.turnOn(),
    turnOffAi: () => aiSwitch.turnOff(),
    async setEngines({ available, defaultEngine }) {
      settings.patch({ detectedEngines: available, defaultEngine });
      await runtime.control({ action: 'redetect_engines' }).catch(() => undefined);
    },
    async selectEngine(engine) {
      settings.patch({ defaultEngine: engine });
      await runtime.switchEngine(engine).catch(() => undefined);
    },
    async setMemoryEnabled(enabled) {
      const id = deviceId.getSnapshot();
      if (!id) return;
      await sdk.devices.update(id, { memory_enabled: enabled });
      await invalidate(qk.devices);
    },
  };

  const devices: TarryClient['devices'] = {
    ...devicesStore,
    async signOutDevice(id) {
      if (id !== deviceId.getSnapshot()) {
        await sdk.devices.signOutDevice(id);
        await invalidate(qk.devices);
        return;
      }
      await registration.detached(() => sdk.devices.signOutDevice(id));
      await leaveThisPc();
    },
    retryRegistration: () => registration.retry(),
  };

  // ---- background services ------------------------------------------------------------
  const services: Services = createServices({
    sdk,
    native: nativeRaw,
    settings,
    supabaseUrl: env.supabaseUrl,
    anonKey: env.anonKey,
    getDeviceId: () => deviceId.getSnapshot(),
    copies,
    onConnected: () => void catchUpPersonalNotes(),
    relay,
    onRestored: () => void invalidate(qk.storage),
  });

  let userStoppedRuntime = false;
  const runtimeControllerWithIntent: RuntimeController = {
    ...runtime,
    async start() {
      userStoppedRuntime = false;
      demoted = false;
      return runtime.start();
    },
    async stop() {
      userStoppedRuntime = true;
      return runtime.stop();
    },
    async restart() {
      userStoppedRuntime = false;
      return runtime.restart();
    },
  };

  const autoStart = opts.autoStart ?? true;
  let offBoot: (() => void) | null = null;
  if (autoStart) {
    void runtime.attach();
    // a linked Mac that is not the Core has no runtime to say it is running, so the app says it itself
    const presence = createPresenceBeat(() => sdk.devices.heartbeat());
    let trayShown: boolean | null = null;
    let wasCore = false;
    const react = () => {
      const a = authStore.getSnapshot();
      const d = devicesStore.getSnapshot();
      const mine = d.devices.find((x) => x.id === d.thisDeviceId);
      presence.set(a.status === 'signedIn' && !!mine && !mine.is_core);
      if (a.status === 'signedIn' && deviceId.getSnapshot()) void services.start(a.user.id);
      if (a.status === 'signedOut') {
        // the stop made on the way out is not a wish about the next sign-in
        userStoppedRuntime = false;
        void services.stop();
      }
      if (a.status === 'signedIn') {
        void registration.register();
        const q = devicesQ.getSnapshot();
        if (q.data) {
          aiMemory.write(a.user.id, q.data.some((x) => x.is_core && !x.revoked_at));
          void registration.verify(q.data);
        }
      }
      const c = coreStore.getSnapshot();
      const tray = c.aiEnabled === true;
      if (tray !== trayShown) {
        trayShown = tray;
        void nativeRaw.setTrayCoreVisible(tray).catch(() => undefined);
      }
      const leftCore = !c.isThisDeviceCore && wasCore;
      // before the calls below: they can change a store this reacts to
      wasCore = c.isThisDeviceCore;
      if (!c.isThisDeviceCore) demoted = false;
      // only once the server says so: a refused "turn off" keeps ai-memory running
      if (leftCore) void runtime.stopMemory();
      const rt = runtime.getSnapshot();
      const onboarding = (() => {
        try {
          return storage.getItem('tarry.onboarding.inProgress') === '1';
        } catch {
          return false;
        }
      })();
      if (a.status === 'signedIn' && c.registered && c.isThisDeviceCore && !onboarding && !userStoppedRuntime && !demoted && rt.phase === 'stopped') {
        void runtime.start().catch(() => undefined);
      }
    };
    const offs = [authStore.subscribe(react), deviceId.subscribe(react), devicesStore.subscribe(react), runtime.subscribe(react), registration.state.subscribe(react)];
    offBoot = () => {
      offs.forEach((o) => o());
      presence.set(false);
    };
    react();
  }

  const client: TarryClient = {
    mode: 'live',
    pet,
    flags: sdk.flags,
    auth,
    core,
    devices,
    profile,
    chat,
    todos,
    reminders,
    bookmarks,
    storage: storageApi,
    notepad: notepadApi,
    calendar,
    wiki,
    subscription,
    settings: settingsPort,
    catalog: catalogPort,
    gmail: gmailPort,
    usage: createUsagePort(runtime),
    models: modelsStore,
    language: {
      async get() {
        const { data: s } = await sdk.supabase.auth.getSession();
        const id = s.session?.user.id;
        if (!id) return null;
        const { data, error } = await sdk.supabase.from('profiles').select('locale').eq('id', id).maybeSingle();
        if (error) throw error;
        const v = data?.locale;
        return v === 'ko' || v === 'en' ? v : null;
      },
      async set(lang) {
        const { data: s } = await sdk.supabase.auth.getSession();
        const id = s.session?.user.id;
        if (!id) throw new Error(tr('runtime.signInRequired'));
        const { error } = await sdk.supabase.from('profiles').update({ locale: lang }).eq('id', id);
        if (error) throw error;
      },
    },
    theme: {
      async get() {
        // getUser() asks the server: the session's copy of user_metadata is stale after another device wrote it
        const { data, error } = await sdk.supabase.auth.getUser();
        if (error) throw error;
        if (!data.user) throw new Error(tr('runtime.signInRequired'));
        const v = (data.user.user_metadata as Record<string, unknown> | undefined)?.theme;
        return v === 'system' || v === 'light' || v === 'dark' ? v : null;
      },
      async set(pref) {
        // updateUser merges top-level keys, so file_key / display_name are kept
        const { error } = await sdk.supabase.auth.updateUser({ data: { theme: pref } });
        if (error) throw error;
      },
    },
    dispose() {
      offBoot?.();
      offAuth();
      clock.stop();
      void services.stop();
      runtime.dispose();
      void sdk.dispose();
    },
  };

  // the UI's native seam: runtime calls go through the controller (config, SSE, token sync)
  const native: NativeApi = {
    ...nativeRaw,
    runtimeStart: () => runtimeControllerWithIntent.start(),
    runtimeStop: () => runtimeControllerWithIntent.stop(),
    runtimeRestart: () => runtimeControllerWithIntent.restart(),
    runtimeStatus: async () => runtime.snapshot(),
    onRuntimeEvent: async (cb) => runtime.subscribe(() => cb({ kind: 'status', status: { type: 'state' } })),
  };

  return { client, sdk, queryClient: qc, runtime: runtimeControllerWithIntent, native, settings, sealSecret: async (value) => sealJson(await fileKey(), value), dispose: client.dispose };
}

export type { RuntimeView };

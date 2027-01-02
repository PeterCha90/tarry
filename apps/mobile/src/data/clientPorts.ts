/**
 * `TarryPorts` backed by `@tarry/client` (Supabase + Realtime + AG-UI) and its TanStack Query cache.
 * Screens never see the client: they use the hooks in `./hooks.ts`, which read these ports.
 */
import { hashKey, type QueryClient } from '@tanstack/react-query';
import {
  TarryError,
  buildChatItems,
  createRestoreResponder,
  deriveAiEnabled,
  deriveCoreStatus,
  describeError,
  heldTransferId,
  pickBulkRestore,
  storageFileOf,
  deriveSubscriptionStatus,
  type ChatItem,
  type TarryClient,
  type ToolCallView,
} from '@tarry/client';
import { sealedSize } from '@tarry/relay/client';
import { catalogFromDevice } from './agentCatalog';
import { createTodoReorder } from './todoReorder';
import { trimGraph } from '@/features/wiki/graphMath';
import { qk, runBelongsTo, setTodoDoneOptimistic } from '@tarry/client/react';
import type { SurfaceStore } from '@tarry/a2ui';
import {
  MemoryStatusSchema,
  type AgentJob,
  type Bookmark,
  type StorageFile,
  type StorageFolder,
  type CalendarEvent,
  type GoogleCalendar,
  type Conversation,
  type Device,
  type FileTransfer,
  type Message,
  type Profile,
  type Reminder,
  type ReminderDefaults,
  type Todo,
  type UiSurface,
} from '@tarry/shared';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { t } from '@/i18n';
import { parseUrlParams } from '@/lib/urlParams';
import { createOAuthReturn } from './oauthReturn';
import { listReceivedFiles, readLocalFile, writeReceivedFile } from '@/native/fileTransfer';
import { presetOnlyAgent } from './agentProfile';
import { createSupportPort } from './supportPort';
import { createPetPort, petKeeperFor } from './petPort';
import { petVault } from './petVault';
import { createAiMemory } from './aiState';
import { createDeviceRegistration } from './deviceRegistration';
import { owePushClear, settlePushClears } from './pushClearOwed';
import { retryOwedUnregister, unregisterPush } from '@/native/push';
import { createHeldIndex, findLocalCopy } from '@/native/restore';
import * as iap from '@/native/iap';
import {
  summarizePlan,
  type AuthState,
  type BookmarksState,
  type StorageState,
  type NotepadHead,
  type NotepadNote,
  type NotepadState,
  type NotepadResult,
  type CalendarState,
  type ChatAttachment,
  type ChatMessage,
  type SearchHit,
  type CoreStatus,
  type DevicesState,
  type MemoryItem,
  type MemoryState,
  type PlanSummary,
  type ProfileState,
  type RemindersState,
  type Result,
  type Store,
  type TarryPorts,
  type TodosState,
  type ToolCallSummary,
  type WikiState,
} from './ports';
import { derive, fromExternal, queryStore, type Snap } from './queryStore';
import { createStore, type MutableStore } from './store';

export interface ClientPortsDeps {
  client: TarryClient;
  queryClient: QueryClient;
  /** `devices.id` of this install, kept in sync with the keychain. */
  initialDeviceId?: string | null;
  /** Deletes a relay blob (`DELETE /files/:id`); absent when no relay is configured. */
  deleteRelayFile?: (transferId: string) => Promise<void>;
}

const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
const okVoid = (): Result => ({ ok: true, value: undefined });
const fail = (error: string): Result<never> => ({ ok: false, error });
const cancelled = (): Result<never> => ({ ok: false, error: '', cancelled: true });

async function attempt<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return ok(await fn());
  } catch (e) {
    return fail(describeError(e));
  }
}

const isoNow = () => new Date().toISOString();

const GOOGLE_REDIRECT_PATH = 'google-callback';

/** The phone draws at most this many pages: a bigger picture would not fit in one bitmap. */
const WIKI_PHONE_NODES = 200;
/** The longest sign-out waits for this phone's push token to be cleared. */
const PUSH_TOKEN_CLEAR_TIMEOUT_MS = 3000;

function trimWikiGraph<G extends { nodes: { id: string }[]; edges: { from: string; to: string }[] }>(g: G, max: number): G {
  const t = trimGraph(g.nodes, g.edges, max);
  return t.nodes === g.nodes ? g : { ...g, ...t };
}

const KNOWN_TOOLS = ['render_ui', 'create_todo', 'update_todo', 'create_event', 'update_event', 'save_bookmark', 'list_todos', 'list_events', 'list_bookmarks', 'memory_search', 'memory_list', 'memory_delete', 'memory_add', 'search_archive', 'read_archive_item', 'save_note', 'update_note', 'save_to_storage', 'search_wiki', 'read_wiki_page', 'gov_doc_guide', 'request_identity', 'request_captcha', 'browser_fill_secret'] as const;
function isKnownTool(name: string): name is (typeof KNOWN_TOOLS)[number] {
  return (KNOWN_TOOLS as readonly string[]).includes(name);
}

/** One-liner (active language) for an agent tool call (`ToolCallChip`). */
export function toolLabel(name: string, detail?: string): string {
  const short = name.replace(/^mcp__[^_]+__/, '');
  const label = isKnownTool(short) ? t(`tools.${short}`) : short.replace(/_/g, ' ');
  return detail && short !== 'render_ui' && detail.length <= 60 ? `${label} · ${detail}` : label;
}

function toToolCall(c: ToolCallView): ToolCallSummary {
  return { id: c.id, name: c.name, label: toolLabel(c.name), status: c.status };
}

// ---- stable "empty" values so snapshots keep identity ---------------------------------------------------------

const EMPTY: never[] = [];

/**
 * File rows behind attachment ids: 보관소 notes and agent jobs keep only transfer ids, so names, sizes and
 * types come from `file_transfers` (`transfers` is null until that list has loaded).
 */
export function attachmentFromTransfer(id: string, transfers: ReadonlyMap<string, FileTransfer> | null, now: number): ChatAttachment {
  const row = transfers?.get(id);
  const mimeType = row?.mime_type ?? null;
  // a row that is gone (purged after expiry) or past expires_at can no longer be downloaded
  const expired = transfers !== null && (!row || Date.parse(row.expires_at) <= now);
  return {
    id,
    name: row?.file_name ?? t('chat.attachment'),
    mimeType,
    size: row?.size ?? null,
    kind: mimeType?.startsWith('image/') ? 'image' : 'file',
    uri: null,
    transfer: expired ? 'expired' : 'ready',
  };
}

export function createClientPorts({ client, queryClient: qc, initialDeviceId, deleteRelayFile }: ClientPortsDeps): TarryPorts {
  const supabase = client.supabase;

  /** Deletes a relay blob nobody will use (a cancelled upload). Best effort: the relay drops it after 48 hours anyway. */
  const dropRelayFile = async (transferId: string): Promise<void> => {
    if (!deleteRelayFile) return;
    try {
      await deleteRelayFile(transferId);
    } catch {
      // see above
    }
  };

  // pending sends that can still be cancelled, by the id of their local bubble
  const pendingSends = new Map<string, AbortController>();

  // ---- auth ------------------------------------------------------------------------------------------------

  const authStore = createStore<AuthState>({ status: 'loading', session: null });
  // state kept outside the query cache that belongs to one account: cleared whenever the account changes
  const accountResets: (() => void)[] = [];
  const applySession = (s: { user: { id: string; email?: string | undefined } } | null) => {
    const prev = authStore.getSnapshot();
    if ((prev.session?.userId ?? null) !== (s?.user.id ?? null)) accountResets.forEach((reset) => reset());
    if (!s) {
      // however the session ended, this phone stops receiving the account's pushes, whatever the server still holds.
      // Not waited for: signing out never depends on it.
      if (prev.status === 'signedIn') void unregisterPush();
      else if (prev.status === 'loading') void retryOwedUnregister();
      if (prev.status !== 'signedOut') authStore.set({ status: 'signedOut', session: null });
      return;
    }
    if (prev.status === 'signedIn' && prev.session?.userId === s.user.id && prev.session.email === (s.user.email ?? '')) return;
    authStore.set({ status: 'signedIn', session: { userId: s.user.id, email: s.user.email ?? '' } });
  };
  client.auth.getSession().then(applySession, () => applySession(null));
  client.auth.onAuthStateChange((_e, session) => applySession(session));

  // ---- device id (keychain) ----------------------------------------------------------------------------------

  const deviceIdStore: MutableStore<string | null | undefined> = createStore<string | null | undefined>(initialDeviceId);
  if (initialDeviceId === undefined) {
    client.keyStore.getDeviceKey().then(
      (k) => deviceIdStore.set(k?.deviceId ?? null),
      () => deviceIdStore.set(null),
    );
  }

  // ---- shared queries --------------------------------------------------------------------------------------------

  const devicesQ = queryStore<Device[]>(qc, { queryKey: [...qk.deviceList, false], queryFn: () => client.devices.list({ includeRevoked: false }) });
  const todosQ = queryStore<Todo[]>(qc, { queryKey: qk.todoList, queryFn: () => client.todos.list() });
  const todoCatsQ = queryStore(qc, { queryKey: qk.todoCategories, queryFn: () => client.todos.listCategories() });
  const bookmarksQ = queryStore<Bookmark[]>(qc, { queryKey: qk.bookmarkList, queryFn: () => client.bookmarks.list() });
  const bookmarkCatsQ = queryStore(qc, { queryKey: qk.bookmarkCategories, queryFn: () => client.bookmarks.listCategories() });
  // realtime changes to storage_folders / storage_files invalidate qk.storage (see keys.ts), so both refetch on their own
  const storageFoldersQ = queryStore<StorageFolder[]>(qc, { queryKey: qk.storageFolders, queryFn: () => client.storage.listFolders() });
  const storageFilesQ = queryStore<StorageFile[]>(qc, { queryKey: qk.storageFiles, queryFn: () => client.storage.listFiles() });
  // realtime changes to notepad_notes invalidate qk.notepad, so the list (and, through it, an open note) refetches on its own
  const notepadQ = queryStore<NotepadHead[]>(qc, { queryKey: qk.notepadList, queryFn: () => client.notepad.list() });
  /**
   * A notepad write. The list cache takes the stored row at once (the list must show the new title the moment the
   * user leaves the note, not after a refetch), then is refreshed in the background. A deleted note and an over-long
   * one are told apart from a plain failure so the editor can react to them.
   */
  const notepadWrite = async (write: () => Promise<NotepadNote>): Promise<NotepadResult<NotepadNote>> => {
    try {
      const note = await write();
      const head: NotepadHead = { id: note.id, head: note.head, createdAt: note.createdAt, updatedAt: note.updatedAt };
      qc.setQueryData<NotepadHead[]>(qk.notepadList, (list) => (list ? [head, ...list.filter((n) => n.id !== note.id)] : list));
      void qc.invalidateQueries({ queryKey: qk.notepad });
      return { ok: true, value: note };
    } catch (e) {
      const error = describeError(e);
      if (e instanceof TarryError && e.code === 'note_not_found') return { ok: false, error, reason: 'gone' };
      if (e instanceof TarryError && e.code === 'validation') return { ok: false, error, reason: 'tooLong' };
      return { ok: false, error };
    }
  };

  /** Conversation list with the account's 보관소 (notes) always present and first; it is created on first load. */
  const loadConversations = async (): Promise<Conversation[]> => {
    const list = await client.chat.listConversations();
    if (list.some((c) => c.kind === 'notes')) return list;
    try {
      return [await client.chat.getOrCreateNotesConversation(), ...list];
    } catch {
      return list; // the notes pane is optional: never break the list because of it
    }
  };
  const isNotes = (id: string) => qc.getQueryData<Conversation[]>(qk.conversations)?.some((c) => c.id === id && c.kind === 'notes') ?? false;
  const conversationsQ = queryStore<Conversation[]>(qc, { queryKey: qk.conversations, queryFn: loadConversations });
  const pendingJobsQ = queryStore<AgentJob[]>(qc, { queryKey: [...qk.jobs, 'pending'], queryFn: () => client.jobs.listPending() });
  const googleQ = queryStore(qc, { queryKey: qk.google, queryFn: () => client.calendar.googleStatus() });
  const calendarsQ = queryStore<GoogleCalendar[]>(qc, { queryKey: qk.calendars, queryFn: () => client.calendar.calendars() });
  // calendar toggles flip the cached list first so the views react on the same frame; returns the undo
  const patchCalendar = (calendarId: string, patch: Partial<GoogleCalendar>) => {
    const prev = qc.getQueryData<GoogleCalendar[]>(qk.calendars);
    if (prev) qc.setQueryData<GoogleCalendar[]>(qk.calendars, prev.map((c) => (c.calendar_id === calendarId ? { ...c, ...patch } : c)));
    return () => {
      if (prev) qc.setQueryData(qk.calendars, prev);
    };
  };
  const reminderDefaultsQ = queryStore<ReminderDefaults>(qc, { queryKey: qk.reminderDefaults, queryFn: () => client.reminders.getDefaults() });
  const allRemindersQ = queryStore<Reminder[]>(qc, {
    queryKey: [...qk.reminders, 'all'],
    queryFn: async () => {
      const res = await supabase.from('reminders').select('*');
      if (res.error) throw new TarryError('unknown', res.error.message, res.error);
      return res.data as unknown as Reminder[];
    },
  });
  const profileQ = queryStore(qc, { queryKey: qk.profile, queryFn: () => client.profile.get() });
  const userProfileQ = queryStore<Profile | null>(qc, {
    queryKey: [...qk.profile, 'user'],
    queryFn: async () => {
      const id = await client.ctx.userId();
      const res = await supabase.from('profiles').select('*').eq('id', id).maybeSingle();
      if (res.error) throw new TarryError('unknown', res.error.message, res.error);
      return (res.data as unknown as Profile | null) ?? null;
    },
  });
  const subscriptionQ = queryStore(qc, { queryKey: qk.subscription, queryFn: () => client.subscription.getStatus() });

  /** Realtime does not cover ui_surfaces for our combined chat key: refetch when surfaces / jobs change. */
  client.realtime.addListener({
    onDbChange: (change) => {
      if (change.table === 'ui_surfaces') void qc.invalidateQueries({ queryKey: [...qk.chat, 'port'] });
    },
  });

  // ---- devices ---------------------------------------------------------------------------------------------------

  const invalidateDevices = () => qc.invalidateQueries({ queryKey: qk.devices });

  const signedInUser = () => authStore.getSnapshot().session?.userId ?? null;

  /** Ends the session on this phone only: the other devices stay signed in. */
  const signOutHere = async () => {
    deviceIdStore.set(null);
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } finally {
      applySession(null);
    }
  };

  // another device lacking a file asks for it on its storage entry; this phone answers from its own copies
  const held = createHeldIndex();
  /** This phone's copy, also one saved under an id the file had before. */
  const localCopy = async (file: StorageFile, received = listReceivedFiles()): Promise<string | null> => {
    const at = (transferId: string) => findLocalCopy({ transfer_id: transferId, size: file.size }, received);
    const id = await heldTransferId(file, (transferId) => at(transferId) !== null, held);
    return id ? at(id) : null;
  };
  /** Every list read notes the ids of the copies here: once a file is sent again, its row no longer names them. */
  const listStoredFiles = async (): Promise<StorageFile[]> => {
    const files = await client.storage.listFiles();
    const received = listReceivedFiles();
    for (const file of files) await localCopy(file, received);
    return files;
  };
  const responder = createRestoreResponder({
    listFiles: listStoredFiles,
    readCopy: async (file) => {
      const uri = await localCopy(file);
      return uri ? readLocalFile(uri) : null;
    },
    upload: async (file, bytes, signal) =>
      (await client.files.send({ data: bytes, fileName: file.file_name, ...(file.mime_type ? { mimeType: file.mime_type } : {}), retain: true, signal })).transferId,
    keepCopy: async (transferId, file, bytes) => {
      try {
        await writeReceivedFile(transferId, file.file_name, bytes);
      } catch (e) {
        // the request stays open and is tried again, so this upload would only pile up
        await client.ctx.relay?.remove?.(transferId).catch(() => undefined);
        throw e;
      }
      held.set(file.id, transferId);
    },
    complete: (id, transferId) => client.storage.completeRestore(id, transferId),
    remove: async (transferId) => client.ctx.relay?.remove?.(transferId),
    sealedSize,
  });
  /** The account this phone is registered for: only then does it answer. */
  let answeringFor: string | null = null;
  let unwatchFiles: (() => void) | null = null;

  const syncRestores = async (options?: { retry?: boolean }): Promise<void> => {
    if (!answeringFor || answeringFor !== signedInUser()) return;
    if (options?.retry) responder.retry();
    try {
      if ((await responder.run()) > 0) await qc.invalidateQueries({ queryKey: qk.storage });
    } catch {
      // offline: the next change or return to the app tries again
    }
  };

  // the list stays observed although no screen shows it, so that a request is seen as it arrives
  const watchFiles = () => {
    let seen = storageFilesQ.getSnapshot().data;
    unwatchFiles?.();
    unwatchFiles = storageFilesQ.subscribe(() => {
      const { data } = storageFilesQ.getSnapshot();
      if (data === seen) return;
      seen = data;
      void syncRestores();
    });
  };

  const askedForPictures = new Set<string>();
  /** Note pictures this phone cannot show are asked for in bulk, once per account per launch. */
  const askForPictures = async (userId: string): Promise<void> => {
    if (signedInUser() !== userId || askedForPictures.has(userId)) return;
    askedForPictures.add(userId);
    try {
      const noteFileIds = await client.notepad.pictureFileIds();
      if (noteFileIds.length === 0) return;
      const [files, transfers] = await Promise.all([client.storage.listFiles(), client.files.listTransfers()]);
      const received = listReceivedFiles();
      const ids = await pickBulkRestore({ noteFileIds, files, transfers, isHeld: async (f) => (await localCopy(f, received)) !== null, now: Date.now() });
      if (ids.length > 0 && signedInUser() === userId) await client.storage.requestRestores(ids);
    } catch {
      // offline: forgotten, so that the next registration asks again
      askedForPictures.delete(userId);
    }
  };

  const storageState = derive<StorageState>([storageFoldersQ, storageFilesQ], ([fo, fi]) => {
    const folders = fo as Snap<StorageFolder[]>;
    const files = fi as Snap<StorageFile[]>;
    return { loading: folders.loading || files.loading, folders: folders.data ?? (EMPTY as StorageFolder[]), files: files.data ?? (EMPTY as StorageFile[]) };
  });

  const registration = createDeviceRegistration({
    userId: signedInUser,
    devices: client.devices,
    onRegistered: async (id) => {
      deviceIdStore.set(id);
      const userId = signedInUser();
      if (userId) {
        void settlePushClears(userId, id, (old) => client.devices.update(old, { push_token: null }), () => client.ctx.userId());
      }
      await invalidateDevices().catch(() => undefined);
      if (userId && signedInUser() === userId) {
        answeringFor = userId;
        watchFiles();
        void syncRestores().then(() => askForPictures(userId));
      }
    },
    onSignedOut: signOutHere,
    listedDevices: () => devicesQ.getSnapshot().data,
    subscribeDevices: (listener) => devicesQ.subscribe(listener),
  });

  const devicesState = derive<DevicesState>([devicesQ, deviceIdStore, registration.state], ([d, id, r]) => {
    const snap = d as Snap<Device[]>;
    const deviceId = id as string | null | undefined;
    const devices = snap.data ?? (EMPTY as Device[]);
    const mine = deviceId ? devices.find((x) => x.id === deviceId && !x.revoked_at) : undefined;
    return { loading: snap.loading || deviceId === undefined, devices, thisDeviceId: mine ? mine.id : null, registration: r as DevicesState['registration'] };
  });

  // ---- is AI on --------------------------------------------------------------------------------------------------

  const aiMemory = createAiMemory();
  /** What this account's AI state was the last time it was read. */
  const rememberedAi = createStore<boolean | null>(null);
  accountResets.push(() => {
    rememberedAi.set(null);
    answeringFor = null;
    unwatchFiles?.();
    unwatchFiles = null;
    responder.reset();
    registration.reset();
    // a list read for the previous account (or signed out) must not answer for this one
    void qc.resetQueries({ queryKey: qk.devices });
  });
  authStore.subscribe(() => {
    const userId = signedInUser();
    if (!userId) return;
    void aiMemory.read(userId).then((on) => {
      if (signedInUser() === userId && rememberedAi.getSnapshot() === null) rememberedAi.set(on);
    });
  });
  /** The list only says something about AI when it is the signed-in account's own. */
  const ownDevices = (list: readonly Device[] | undefined) => {
    const userId = signedInUser();
    return userId && list?.every((d) => d.user_id === userId) ? list : undefined;
  };
  const rememberAi = () => {
    const userId = signedInUser();
    const list = ownDevices(devicesQ.getSnapshot().data);
    const on = list ? deriveAiEnabled(list, null) : null;
    if (!userId || on === null || on === rememberedAi.getSnapshot()) return;
    rememberedAi.set(on);
    void aiMemory.write(userId, on);
  };

  // ---- core status -------------------------------------------------------------------------------------------------

  const engineOverride = createStore<{ engine: CoreStatus['engine']; sharedEngine: CoreStatus['engine'] } | null>(null);
  const clock = ((): Store<number> => {
    let now = Date.now();
    const listeners = new Set<() => void>();
    let timer: ReturnType<typeof setInterval> | null = null;
    return {
      getSnapshot: () => now,
      subscribe(l) {
        listeners.add(l);
        if (!timer) {
          timer = setInterval(() => {
            now = Date.now();
            listeners.forEach((fn) => fn());
          }, 15_000);
        }
        return () => {
          listeners.delete(l);
          if (listeners.size === 0 && timer) {
            clearInterval(timer);
            timer = null;
          }
        };
      },
    };
  })();
  const liveStore = fromExternal(client.live.subscribe, client.live.getSnapshot);

  const coreStatus = derive<CoreStatus>([devicesQ, liveStore, clock, pendingJobsQ, engineOverride, rememberedAi], ([d, live, now, pending, override, remembered]) => {
    const devices = (d as Snap<Device[]>).data ?? (EMPTY as Device[]);
    const shared = (live as ReturnType<typeof client.live.getSnapshot>).shared;
    const core = deriveCoreStatus(devices, now as number);
    const queued = ((pending as Snap<AgentJob[]>).data ?? []).filter((j) => j.status === 'queued').length;
    const parsedMemory = MemoryStatusSchema.safeParse(core.core?.memory_status);
    const ov = override as { engine: CoreStatus['engine']; sharedEngine: CoreStatus['engine'] } | null;
    // a local engine choice stays until the runtime reports a different engine than the one we saw when choosing
    const engine = ov && ov.sharedEngine === shared.engine ? ov.engine : shared.engine;
    return {
      online: core.online,
      hasCore: core.core !== null,
      coreName: core.core?.name ?? null,
      engine,
      availableEngines: shared.availableEngines,
      aiEnabled: deriveAiEnabled(ownDevices((d as Snap<Device[]>).data), remembered as boolean | null),
      queueLength: Math.max(shared.queueLength, queued),
      memoryStatus: core.online ? shared.memoryStatus : parsedMemory.success ? parsedMemory.data : 'unavailable',
      memoryEnabled: core.core?.memory_enabled ?? false,
      agentCatalog: catalogFromDevice(core.core),
      lastSeenAt: core.lastSeenAt,
    };
  });
  const coreState: Store<CoreStatus> = {
    getSnapshot: coreStatus.getSnapshot,
    subscribe(listener) {
      const off = coreStatus.subscribe(listener);
      const offMemory = devicesQ.subscribe(rememberAi);
      rememberAi();
      return () => {
        off();
        offMemory();
      };
    },
  };

  // ---- chat ---------------------------------------------------------------------------------------------------------

  interface PortChatData {
    messages: Message[];
    surfaces: UiSurface[];
  }

  const localMessages = createStore<Record<string, ChatMessage[]>>({});
  /** Attachments of messages sent from this phone, by message id (the DB row has no attachment info). */
  const sentAttachments = new Map<string, ChatAttachment[]>();
  const surfaceCache = new Map<string, { sig: string; store: SurfaceStore }>();
  const messageStores = new Map<string, Store<ChatMessage[]>>();
  // same key as ClientEffects' incoming-file watcher; realtime file_transfers changes invalidate qk.files
  const transfersQ = queryStore<FileTransfer[]>(qc, { queryKey: [...qk.files, 'list'], queryFn: () => client.files.listTransfers() });
  let ensuring: Promise<Conversation> | null = null;

  const mapItem = (item: ChatItem, jobs: readonly AgentJob[], rows: readonly Message[] = [], transfers: ReadonlyMap<string, FileTransfer> | null = null): ChatMessage => {
    const row = item.role === 'user' && item.messageId ? rows.find((m) => m.id === item.messageId) : undefined;
    const editedAt = row?.edited_at ?? null;
    // 댓글: the agent bubble this message comments on (absent on rows read before the column existed)
    const replyToId = row?.reply_to_id ?? null;
    const now = Date.now();
    let attachments: ChatAttachment[] = (item.messageId && sentAttachments.get(item.messageId)) || [];
    if (attachments.length === 0 && item.attachmentTransferIds?.length) {
      // 보관소 notes keep their files on the message itself (no job)
      attachments = item.attachmentTransferIds.map((id) => attachmentFromTransfer(id, transfers, now));
    }
    if (attachments.length === 0 && item.messageId && item.role === 'user') {
      const job = jobs.find((j) => j.message_id === item.messageId);
      const ids = (job?.payload as { attachment_transfer_ids?: unknown } | null)?.attachment_transfer_ids;
      if (Array.isArray(ids)) {
        attachments = ids.filter((x): x is string => typeof x === 'string').map((id) => attachmentFromTransfer(id, transfers, now));
      }
    }
    return {
      id: item.key,
      role: item.role,
      content: item.text,
      status: item.status,
      createdAt: item.createdAt ?? isoNow(),
      engine: null,
      toolCalls: item.toolCalls.map(toToolCall),
      attachments,
      surfaceIds: item.surfaceIds,
      surfaces: item.surfaces,
      delivery: item.delivery === 'queued' ? 'queued' : item.delivery === 'failed' ? 'failed' : 'sent',
      ...(editedAt ? { editedAt } : {}),
      ...(replyToId ? { replyToId } : {}),
    };
  };

  // how far back each conversation's messages are loaded for this session (a search hit older than the first page)
  const revealedSince = new Map<string, string>();
  accountResets.push(() => revealedSince.clear());
  const loadPortData = async (conversationId: string): Promise<PortChatData> => {
    const since = revealedSince.get(conversationId);
    const page = await client.chat.listMessages(conversationId, since ? { since } : { limit: 60 });
    const ids = page.messages.filter((m) => m.role === 'agent' && m.surface_ids.length > 0).map((m) => m.id);
    const surfaces = ids.length > 0 ? await client.chat.listSurfaces(ids) : [];
    return { messages: page.messages, surfaces };
  };

  const messagesOf = (conversationId: string): Store<ChatMessage[]> => {
    const existing = messageStores.get(conversationId);
    if (existing) return existing;
    const dataQ = queryStore<PortChatData>(qc, {
      queryKey: [...qk.chat, 'port', conversationId],
      queryFn: () => loadPortData(conversationId),
      // A chat opened once stays loaded while the app runs. Dropped after the usual ten minutes, coming back to it
      // (from 보관소, say) showed the empty-chat screen for a moment before its messages returned.
      gcTime: Infinity,
    });
    const jobsQ = queryStore<AgentJob[]>(qc, { queryKey: qk.jobsFor(conversationId), queryFn: () => client.jobs.listRecent(conversationId) });
    const store = derive<ChatMessage[]>([dataQ, jobsQ, liveStore, localMessages, transfersQ], ([d, j, l, local, f]) => {
      const data = (d as Snap<PortChatData>).data;
      const jobs = (j as Snap<AgentJob[]>).data ?? (EMPTY as AgentJob[]);
      const live = l as ReturnType<typeof client.live.getSnapshot>;
      const runs: Record<string, (typeof live.runs)[string]> = {};
      const order: string[] = [];
      for (const id of live.order) {
        const run = live.runs[id];
        if (run && runBelongsTo(run, conversationId)) {
          runs[id] = run;
          order.push(id);
        }
      }
      const items = buildChatItems({ messages: data?.messages ?? [], surfaceRows: data?.surfaces ?? [], runs, runOrder: order, jobs });
      const transferRows = (f as Snap<FileTransfer[]>).data;
      const transferMap = transferRows ? new Map(transferRows.map((r) => [r.id, r])) : null;
      // keep SurfaceStore identity across recomputes (their local UI state lives per store)
      const byMessage = new Map<string, UiSurface[]>();
      for (const row of data?.surfaces ?? []) byMessage.set(row.message_id, [...(byMessage.get(row.message_id) ?? []), row]);
      const mapped = items.map((item) => {
        const msg = mapItem(item, jobs, data?.messages ?? [], transferMap);
        const rows = item.messageId ? byMessage.get(item.messageId) : undefined;
        if (rows && item.surfaces) {
          const sig = rows.map((r) => `${r.id}:${r.updated_at}`).join('|');
          const cached = surfaceCache.get(item.messageId as string);
          if (cached && cached.sig === sig) msg.surfaces = cached.store;
          else surfaceCache.set(item.messageId as string, { sig, store: item.surfaces });
        }
        return msg;
      });
      const pending = (local as Record<string, ChatMessage[]>)[conversationId] ?? [];
      return pending.length > 0 ? [...mapped, ...pending] : mapped;
    });
    messageStores.set(conversationId, store);
    return store;
  };

  const invalidateChat = () => Promise.all([qc.invalidateQueries({ queryKey: qk.chat }), qc.invalidateQueries({ queryKey: qk.jobs })]);

  // ---- todos ---------------------------------------------------------------------------------------------------------

  /** `rows` in the order of `ids`; a row that is not named keeps its place after them. */
  const sortByIds = <T extends { id: string }>(rows: readonly T[], ids: readonly string[]): T[] => {
    const at = new Map(ids.map((id, i) => [id, i]));
    return [...rows].sort((a, b) => (at.get(a.id) ?? ids.length) - (at.get(b.id) ?? ids.length));
  };

  // shown at once, like the categories: the list must follow the finger, not wait for the server
  const reorderTodos = createTodoReorder(qc, (ids) => client.todos.reorder(ids));

  const todosState = derive<TodosState>([todosQ, todoCatsQ], ([t, c]) => {
    const ts = t as Snap<Todo[]>;
    const cs = c as Snap<TodosState['categories']>;
    return { loading: ts.loading || cs.loading, todos: ts.data ?? (EMPTY as Todo[]), categories: cs.data ?? (EMPTY as TodosState['categories']) };
  });

  const offsetsToSpec = (offsets: number[] | undefined) => (offsets === undefined ? ('default' as const) : offsets.length === 0 ? ('none' as const) : offsets);
  const planOf = (outcome: { plan: Parameters<typeof summarizePlan>[0] } | null): PlanSummary | null => (outcome ? summarizePlan(outcome.plan) : null);
  const invalidateReminders = () => qc.invalidateQueries({ queryKey: qk.reminders });

  /** Reminder offsets of todos deleted in this session, for "undo" (`restoreTodo`). */
  const deletedTodoReminders = new Map<string, number[]>();
  accountResets.push(() => deletedTodoReminders.clear());

  const requireTodo = async (id: string): Promise<Todo> => {
    const todo = await client.todos.get(id);
    if (!todo) throw new TarryError('validation', t('errors.todoNotFound'));
    return todo;
  };
  const requireEvent = async (id: string): Promise<CalendarEvent> => {
    const e = await client.calendar.get(id);
    if (!e) throw new TarryError('validation', t('errors.eventNotFound'));
    return e;
  };

  async function applyExplicitReminders(type: 'todo' | 'event', id: string, targetAt: string | null, offsets: number[]) {
    await client.reminders.clear(type, id);
    if (!targetAt) return null;
    const outcome = await client.reminders.createFor({ type, id, targetAt }, offsets.length === 0 ? 'none' : offsets);
    await invalidateReminders();
    return outcome;
  }

  // ---- calendar ------------------------------------------------------------------------------------------------------

  const calendarWindow = () => {
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setMonth(from.getMonth() - 2, 1);
    const to = new Date(from);
    to.setMonth(to.getMonth() + 16);
    return { from: from.toISOString(), to: to.toISOString() };
  };
  const win = calendarWindow();
  const eventsQ = queryStore<CalendarEvent[]>(qc, { queryKey: qk.events(win.from, win.to), queryFn: () => client.calendar.list(win) });
  const calendarState = derive<CalendarState>([googleQ, eventsQ, calendarsQ], ([g, e, c]) => {
    const gs = g as Snap<{ account: CalendarState['google']; canListCalendars: boolean }>;
    const es = e as Snap<CalendarEvent[]>;
    const cs = c as Snap<GoogleCalendar[]>;
    return {
      loading: gs.loading || (gs.data?.account ? es.loading : false),
      google: gs.data?.account ?? null,
      events: es.data ?? (EMPTY as CalendarEvent[]),
      calendars: cs.data ?? (EMPTY as GoogleCalendar[]),
      canListCalendars: gs.data?.canListCalendars ?? true,
    };
  });

  // ---- memory --------------------------------------------------------------------------------------------------------

  const memoryStore = createStore<MemoryState>({ status: 'idle', items: [], query: '', error: null });
  let memoryRequest = 0;
  accountResets.push(() => {
    memoryRequest += 1; // an answer still on its way belongs to the previous account
    memoryStore.set({ status: 'idle', items: [], query: '', error: null });
  });
  const toItem = (p: { pagePath: string; title?: string | undefined; excerpt?: string | undefined; updatedAt?: string | undefined; project?: string | undefined; kind: MemoryItem['kind'] }): MemoryItem => ({
    path: p.pagePath,
    title: p.title ?? p.pagePath.split('/').pop() ?? p.pagePath,
    snippet: p.excerpt ?? '',
    project: p.project ?? '',
    kind: p.kind,
    updatedAt: p.updatedAt ?? null,
  });

  // ---- wiki ----------------------------------------------------------------------------------------------------------

  const wikiEmpty = (status: WikiState['status'], error: string | null = null): WikiState => ({ status, nodes: [], edges: [], stats: null, error });
  const wikiStore = createStore<WikiState>(wikiEmpty('idle'));
  let wikiRequest = 0;
  accountResets.push(() => {
    wikiRequest += 1;
    wikiStore.set(wikiEmpty('idle'));
  });
  /** Job failures that are a state, not an error: `core_offline` (not reachable) and `memory_unavailable` (wiki cannot run). */
  const wikiFailure = (e: unknown): WikiState['status'] | null => {
    if (!(e instanceof TarryError)) return null;
    if (e.code === 'core_offline') return 'offline';
    // the Core fails the job with `memory_unavailable` (message `memory_<state>`) when ai-memory is off or not installed
    // (`memory_unavailable`, or `memory_off` for the wiki's own switch)
    if (e.code === 'job_failed' && /memory_(unavailable|off)/.test(e.message)) return 'unavailable';
    return null;
  };

  // ---- profile ---------------------------------------------------------------------------------------------------------

  const profileState = derive<ProfileState>([profileQ, userProfileQ], ([a, p]) => {
    const stored = (a as Snap<ProfileState['agent']>).data;
    const agent = stored ? presetOnlyAgent(stored) : stored;
    const prof = (p as Snap<Profile | null>).data ?? null;
    return {
      loading: !agent && (a as Snap<unknown>).loading,
      profile: prof,
      agent: agent ?? { user_id: '', name: '태리', image_url: null, preset_id: 'dog-01', updated_at: isoNow() },
    };
  });

  const oauthReturn = createOAuthReturn();
  const petKeeper = petKeeperFor(client, petVault);
  const pet = createPetPort({ keeper: petKeeper, userId: { getSnapshot: signedInUser, subscribe: authStore.subscribe } });

  return {
    auth: {
      state: authStore,
      signInWithPassword: (email, password) => attempt(async () => void (await client.auth.signInWithPassword(email.trim(), password))),
      signUp: (email, password) =>
        attempt(async () => {
          const res = await client.auth.signUp(email.trim(), password, { redirectTo: Linking.createURL('auth/callback') });
          return { needsEmailConfirmation: res.needsEmailConfirmation };
        }),
      requestEmailOtp: (email) => attempt(() => client.auth.sendEmailOtp(email.trim(), { redirectTo: Linking.createURL('auth/callback') })),
      verifyEmailOtp: (email, code) =>
        attempt(async () => {
          try {
            await client.auth.verifyEmailOtp(email.trim(), code.trim(), 'email');
          } catch (first) {
            // a sign-up confirmation code is of type `signup`
            try {
              await client.auth.verifyEmailOtp(email.trim(), code.trim(), 'signup');
            } catch {
              throw first;
            }
          }
        }),
      signInWithProvider: (provider) =>
        attempt(async () => {
          // the same link as the email flows, so Android's deep-link routing lands on a real screen
          const redirect = Linking.createURL('auth/callback');
          const flow = await client.auth.startOAuth(provider, { redirectTo: redirect });
          oauthReturn.begin(flow);
          try {
            const res = await WebBrowser.openAuthSessionAsync(flow.url, redirect);
            if (res.type === 'success') await oauthReturn.complete(res.url);
            else if (oauthReturn.waiting(flow)) return { cancelled: true }; // sheet closed without coming back
            else await oauthReturn.result(); // the callback screen got the link first
          } catch (e) {
            if (e instanceof TarryError && e.code === 'oauth_cancelled') return { cancelled: true };
            throw e;
          } finally {
            oauthReturn.abandon(flow);
          }
          return { cancelled: false };
        }),
      handleAuthCallbackUrl: (url) =>
        attempt(async () => {
          const params = parseUrlParams(url);
          const err = params.error_description ?? params.error;
          // a Google / Apple return: only the flow that asked can redeem its code
          if (params.code || err) {
            const viaOAuth = oauthReturn.complete(url);
            if (viaOAuth) return void (await viaOAuth);
          }
          if (err) throw new TarryError('unknown', err);
          const access = params.access_token;
          const refresh = params.refresh_token;
          const code = params.code;
          const tokenHash = params.token_hash;
          if (access && refresh) {
            const { error } = await supabase.auth.setSession({ access_token: access, refresh_token: refresh });
            if (error) throw error;
          } else if (code) {
            const { error } = await supabase.auth.exchangeCodeForSession(code);
            if (error) throw error;
          } else if (tokenHash) {
            const type = (params.type ?? 'email') as 'email' | 'signup' | 'magiclink' | 'recovery' | 'invite' | 'email_change';
            const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
            if (error) throw error;
          } else {
            throw new TarryError('validation', t('errors.noSessionLink'));
          }
        }),
      async signOut() {
        // while there is still a session: a signed-out phone must not get this account's reminders
        const id = deviceIdStore.getSnapshot();
        const userId = signedInUser();
        if (id) {
          let cleared = false;
          // a stalled connection must not hold up signing out
          let timer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            client.devices.update(id, { push_token: null }).then(
              () => (cleared = true),
              () => undefined,
            ),
            new Promise<void>((resolve) => (timer = setTimeout(resolve, PUSH_TOKEN_CLEAR_TIMEOUT_MS))),
          ]);
          clearTimeout(timer);
          // finished at this account's next sign-in here
          if (!cleared && userId) await owePushClear(userId, id);
        }
        try {
          await client.auth.signOut();
        } finally {
          applySession(null);
        }
      },
    },

    devices: {
      state: devicesState,
      ensureRegistered: () => registration.ensure(),
      signOutDevice: (deviceId) =>
        attempt(async () => {
          const mine = deviceId === deviceIdStore.getSnapshot();
          // stop watching first, so our own sign-out is not mistaken for someone else's
          if (mine) registration.reset();
          try {
            await client.devices.signOutDevice(deviceId);
          } catch (e) {
            if (mine) void registration.ensure(); // still signed in: watch again
            throw e;
          }
          if (mine) await signOutHere();
          else await invalidateDevices();
        }),
      async updatePushToken(token) {
        const id = deviceIdStore.getSnapshot();
        if (!id) return;
        await client.devices.update(id, { push_token: token });
      },
    },

    core: {
      state: coreState,
      async selectEngine(engine) {
        const shared = client.live.getSnapshot().shared;
        const from = shared.engine ?? shared.availableEngines.find((e) => e !== engine) ?? 'claude-code';
        engineOverride.set({ engine, sharedEngine: shared.engine });
        if (from === engine) return;
        try {
          await client.chat.requestEngineSwitch({ conversationId: null, from, to: engine });
          void qc.invalidateQueries({ queryKey: qk.jobs });
        } catch (e) {
          engineOverride.set(null);
          throw e;
        }
      },
    },

    chat: {
      conversations: derive<Conversation[]>([conversationsQ], ([c]) => (c as Snap<Conversation[]>).data ?? (EMPTY as Conversation[])),
      messages: messagesOf,
      async createConversation() {
        const c = await client.chat.createConversation();
        await qc.invalidateQueries({ queryKey: qk.conversations });
        return c;
      },
      ensureConversation() {
        // one in flight at a time: remounts / strict-mode effects must not create several empty conversations
        ensuring ??= (async () => {
          const list = await qc.fetchQuery({ queryKey: qk.conversations, queryFn: loadConversations, staleTime: 0 });
          // never open 보관소 (notes) by default: the newest chat conversation, else a new one
          const first = list.find((c) => c.kind !== 'notes');
          if (first) return first;
          const c = await client.chat.createConversation();
          await qc.invalidateQueries({ queryKey: qk.conversations });
          return c;
        })().finally(() => {
          ensuring = null;
        });
        return ensuring;
      },
      async send({ conversationId, text, engine, attachments, replyToId, openNoteId }) {
        const files = attachments ?? [];
        const trimmed = text.trim();
        if (!trimmed && files.length === 0) return fail(t('errors.nothingToSend'));
        const pendingId = `local:${client.ctx.newId()}`;
        const localAtts: ChatAttachment[] = files.map((a) => ({
          id: `${pendingId}:${a.uri}`,
          name: a.name,
          mimeType: a.mimeType,
          size: a.size,
          kind: a.kind,
          uri: a.uri,
          transfer: 'uploading',
        }));
        if (files.length > 0) {
          const pending: ChatMessage = {
            id: pendingId,
            role: 'user',
            content: trimmed,
            status: 'complete',
            createdAt: isoNow(),
            engine: engine ?? null,
            toolCalls: [],
            attachments: localAtts,
            surfaceIds: [],
            delivery: 'sent',
            ...(replyToId ? { replyToId } : {}),
          };
          localMessages.update((m) => ({ ...m, [conversationId]: [...(m[conversationId] ?? []), pending] }));
        }
        const dropPending = () =>
          localMessages.update((m) => ({ ...m, [conversationId]: (m[conversationId] ?? []).filter((x) => x.id !== pendingId) }));
        const controller = new AbortController();
        const { signal } = controller;
        if (files.length > 0) pendingSends.set(pendingId, controller);
        const transferIds: string[] = [];
        try {
          for (const a of files) {
            if (signal.aborted) break;
            const bytes = await readLocalFile(a.uri);
            if (signal.aborted) break;
            const { transferId } = await client.files.send({ data: bytes, fileName: a.name, ...(a.mimeType ? { mimeType: a.mimeType } : {}), ...(isNotes(conversationId) ? { retain: true } : {}), signal });
            transferIds.push(transferId);
          }
          if (signal.aborted) throw new Error('aborted');
          // from here the message is being created: too late to cancel
          pendingSends.delete(pendingId);
          // 보관소: store the note only (no job, no engine); the agent never answers there
          const res = isNotes(conversationId)
            ? await client.chat.sendNote({
                conversationId,
                text: trimmed,
                ...(transferIds.length > 0 ? { attachmentTransferIds: transferIds } : {}),
              })
            : await client.chat.sendMessage({
                conversationId,
                text: trimmed || (files.length > 0 ? t('chat.sentFile') : ''),
                ...(engine ? { engine } : {}),
                ...(transferIds.length > 0 ? { attachmentTransferIds: transferIds } : {}),
                ...(replyToId ? { replyToMessageId: replyToId } : {}),
                ...(openNoteId ? { openNoteId } : {}),
              });
          if (files.length > 0) sentAttachments.set(res.message.id, localAtts.map((a) => ({ ...a, transfer: 'ready' as const })));
          await invalidateChat();
          pendingSends.delete(pendingId);
          dropPending();
          return ok({ messageId: res.message.id });
        } catch (e) {
          pendingSends.delete(pendingId);
          dropPending();
          if (signal.aborted) {
            // a cancel is not a failure: the files that already landed go, and the caller stays quiet
            await Promise.all(transferIds.map(dropRelayFile));
            return cancelled();
          }
          return fail(describeError(e));
        }
      },
      cancelSend(pendingMessageId) {
        const c = pendingSends.get(pendingMessageId);
        if (!c) return;
        pendingSends.delete(pendingMessageId);
        c.abort();
        // the bubble goes at once; `send` cleans up the relay when its upload call returns
        localMessages.update((m) => {
          const next: typeof m = {};
          for (const [id, list] of Object.entries(m)) next[id] = list.filter((x) => x.id !== pendingMessageId);
          return next;
        });
      },
      search: (keyword) =>
        attempt(async () => {
          const rows = await client.chat.searchMessages(keyword);
          const hits: SearchHit[] = [];
          for (const m of rows) {
            if (m.conversation_id === null) continue;
            hits.push({ messageId: m.id, conversationId: m.conversation_id, role: m.role === 'user' ? 'user' : 'agent', text: m.content, createdAt: m.created_at });
          }
          return hits;
        }),
      revealMessage: (conversationId, createdAt) =>
        attempt(async () => {
          const known = revealedSince.get(conversationId);
          if (!known || createdAt < known) revealedSince.set(conversationId, createdAt);
          // loads now (even with no screen watching it); later refetches keep the same reach
          await qc.fetchQuery({ queryKey: [...qk.chat, 'port', conversationId], queryFn: () => loadPortData(conversationId), staleTime: 0 });
        }),
      async editMessage(id, text) {
        const trimmed = text.trim();
        if (!trimmed) return fail(t('errors.enterContent'));
        const prefix = [...qk.chat, 'port'];
        const snapshots = qc.getQueriesData<PortChatData>({ queryKey: prefix });
        // optimistic: show the new text right away, roll back on failure
        for (const [key, data] of snapshots) {
          if (!data?.messages.some((m) => m.id === id)) continue;
          qc.setQueryData<PortChatData>(key, { ...data, messages: data.messages.map((m) => (m.id === id ? { ...m, content: trimmed, edited_at: isoNow() } : m)) });
        }
        try {
          const row = await client.chat.editMessage(id, trimmed);
          for (const [key] of snapshots) {
            qc.setQueryData<PortChatData | undefined>(key, (d) => (d ? { ...d, messages: d.messages.map((m) => (m.id === id ? row : m)) } : d));
          }
          return okVoid();
        } catch (e) {
          for (const [key, data] of snapshots) qc.setQueryData(key, data);
          return fail(describeError(e));
        }
      },
      async deleteMessage(id) {
        const prefix = [...qk.chat, 'port'];
        const snapshots = qc.getQueriesData<PortChatData>({ queryKey: prefix });
        const fileIds = snapshots.flatMap(([, d]) => d?.messages.find((m) => m.id === id)?.attachment_transfer_ids ?? []);
        // optimistic: the note leaves the list right away, back on failure
        for (const [key, data] of snapshots) {
          if (!data?.messages.some((m) => m.id === id)) continue;
          qc.setQueryData<PortChatData>(key, { ...data, messages: data.messages.filter((m) => m.id !== id) });
        }
        try {
          await client.chat.deleteMessage(id);
        } catch (e) {
          for (const [key, data] of snapshots) qc.setQueryData(key, data);
          return fail(describeError(e));
        }
        // The row is gone for good, so only now are the relay copies cleaned up. A file that also has a 저장소 entry
        // stays on the relay for that entry. Best effort: the relay drops them after 48 hours anyway.
        try {
          if (deleteRelayFile && fileIds.length > 0) {
            // every answer before any delete: one that cannot be had means nothing is deleted
            const stored = await Promise.all(fileIds.map((id) => client.storage.isFileStored(id)));
            for (const [i, fileId] of fileIds.entries()) {
              if (stored[i]) continue;
              try {
                await deleteRelayFile(fileId);
              } catch (e) {
                const status = (e as { status?: number } | null)?.status;
                if (status !== 404 && status !== 410) throw e; // already gone is fine
              }
            }
          }
        } catch {
          // see above
        }
        await qc.invalidateQueries({ queryKey: qk.chat });
        await qc.invalidateQueries({ queryKey: qk.files });
        return okVoid();
      },
      deleteConversation: (id) =>
        attempt(async () => {
          if (isNotes(id)) throw new Error(t('errors.notesUndeletable'));
          await client.chat.deleteConversation(id);
          messageStores.delete(id);
          await qc.invalidateQueries({ queryKey: qk.chat });
        }),
      deleteMessagesBefore: (conversationId, before) =>
        attempt(async () => {
          await client.chat.deleteMessagesBetween({ from: new Date(0), to: before, conversationId });
          await qc.invalidateQueries({ queryKey: qk.chat });
        }),
      deleteAttachment: (messageId, attachmentId) =>
        attempt(async () => {
          // a file that also has a 저장소 entry is kept for that entry; if the drawer cannot be asked, nothing is deleted
          if (deleteRelayFile && !(await client.storage.isFileStored(attachmentId))) {
            try {
              await deleteRelayFile(attachmentId);
            } catch (e) {
              // already gone (expired / every device took it): only the note needs fixing
              const status = (e as { status?: number } | null)?.status;
              if (status !== 404 && status !== 410) throw e;
            }
          }
          await client.chat.removeAttachment(messageId, attachmentId);
          await qc.invalidateQueries({ queryKey: qk.chat });
          await qc.invalidateQueries({ queryKey: qk.files });
        }),
      hideAttachment: (messageId, a, folderId = null) =>
        attempt(async () => {
          // the storage entry first: if taking the file out of the note fails, it is still in both places, never in neither
          // also an entry made from this upload that has since moved on to a newer one
          if (!storageFileOf(a.id, await client.storage.listFiles())) {
            await client.storage.addFile({ transferId: a.id, fileName: a.name, mimeType: a.mimeType, size: a.size ?? 0, folderId }).catch((e) => {
              // 23505: filed meanwhile, which is what was wanted
              if (!(e instanceof TarryError && (e.cause as { code?: string } | undefined)?.code === '23505')) throw e;
            });
          }
          try {
            await client.chat.removeAttachment(messageId, a.id);
          } finally {
            // also after a failure: the new entry is already there
            await qc.invalidateQueries({ queryKey: qk.storage });
            await qc.invalidateQueries({ queryKey: qk.chat });
          }
        }),
    },

    todos: {
      state: todosState,
      createTodo: (input) =>
        attempt(async () => {
          const res = await client.todos.create({
            title: input.title,
            categoryId: input.categoryId,
            dueAt: input.dueAt,
            ...(input.memo !== undefined ? { memo: input.memo } : {}),
            reminders: offsetsToSpec(input.reminderOffsetsMin),
          });
          await Promise.all([qc.invalidateQueries({ queryKey: qk.todos }), invalidateReminders()]);
          return { todo: res.todo, plan: planOf(res.reminders) };
        }),
      updateTodo: (id, patch) =>
        attempt(async () => {
          const fields = {
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.categoryId !== undefined ? { category_id: patch.categoryId } : {}),
            ...(patch.dueAt !== undefined ? { due_at: patch.dueAt } : {}),
            ...(patch.memo !== undefined ? { memo: patch.memo } : {}),
          };
          // an empty update is not a valid PostgREST request (reminder-only edits)
          const todo = Object.keys(fields).length > 0 ? await client.todos.update(id, fields) : await requireTodo(id);
          let plan: PlanSummary | null = null;
          if (patch.reminderOffsetsMin) plan = planOf(await applyExplicitReminders('todo', id, todo.due_at, patch.reminderOffsetsMin));
          await Promise.all([qc.invalidateQueries({ queryKey: qk.todos }), invalidateReminders()]);
          return { todo, plan };
        }),
      setDone: (id, done) => attempt(async () => void (await setTodoDoneOptimistic(qc, client, id, done))),
      deleteTodo: (id) =>
        attempt(async () => {
          // the server drops a todo's reminders with it: remember them for "undo"
          const offsets = await client.reminders.list('todo', id).then((rs) => rs.map((r) => r.offset_min), () => null);
          await client.todos.delete(id);
          if (offsets) deletedTodoReminders.set(id, offsets);
          await qc.invalidateQueries({ queryKey: qk.todos });
        }),
      restoreTodo: (todo) =>
        attempt(async () => {
          const res = await supabase.from('todos').insert(todo as never);
          if (res.error) throw new TarryError('unknown', res.error.message, res.error);
          // the insert applied the default reminders: put back what the todo had (possibly none)
          const offsets = deletedTodoReminders.get(todo.id);
          deletedTodoReminders.delete(todo.id);
          if (offsets) await applyExplicitReminders('todo', todo.id, todo.due_at, offsets);
          await Promise.all([qc.invalidateQueries({ queryKey: qk.todos }), invalidateReminders()]);
        }),
      createCategory: (name) =>
        attempt(async () => {
          const c = await client.todos.createCategory(name);
          await qc.invalidateQueries({ queryKey: qk.todos });
          return c;
        }),
      renameCategory: (id, name) =>
        attempt(async () => {
          await client.todos.updateCategory(id, { name });
          await qc.invalidateQueries({ queryKey: qk.todos });
        }),
      reorderCategories: (ids) =>
        attempt(async () => {
          // shown at once: the rows must move under the finger, not after the server answered
          const before = qc.getQueryData<TodosState['categories']>(qk.todoCategories);
          if (before) qc.setQueryData(qk.todoCategories, sortByIds(before, ids));
          try {
            await client.todos.reorderCategories(ids);
          } catch (e) {
            if (before) qc.setQueryData(qk.todoCategories, before);
            throw e;
          } finally {
            await qc.invalidateQueries({ queryKey: qk.todoCategories });
          }
        }),
      reorder: (ids) => attempt(() => reorderTodos(ids)),
      deleteCategory: (id) =>
        attempt(async () => {
          await client.todos.deleteCategory(id);
          await qc.invalidateQueries({ queryKey: qk.todos });
        }),
    },

    reminders: {
      state: derive<RemindersState>([reminderDefaultsQ, allRemindersQ], ([d, r]) => {
        const defaults = (d as Snap<ReminderDefaults>).data?.offsets_min ?? [120];
        const byTarget: Record<string, number[]> = {};
        for (const row of (r as Snap<Reminder[]>).data ?? []) {
          const key = `${row.target_type}:${row.target_id}`;
          (byTarget[key] ??= []).push(row.offset_min);
        }
        for (const list of Object.values(byTarget)) list.sort((a, b) => b - a);
        return { defaults, byTarget };
      }),
      setDefaults: (offsets) =>
        attempt(async () => {
          await client.reminders.setDefaults(offsets);
          await qc.invalidateQueries({ queryKey: qk.reminderDefaults });
        }),
      setForTarget: (type, id, offsets) =>
        attempt(async () => {
          const target =
            type === 'todo'
              ? ((await client.todos.get(id))?.due_at ?? null)
              : ((await client.calendar.get(id))?.start_at ?? null);
          await applyExplicitReminders(type, id, target, offsets);
        }),
    },

    bookmarks: {
      state: derive<BookmarksState>([bookmarksQ, bookmarkCatsQ], ([b, c]) => {
        const bs = b as Snap<Bookmark[]>;
        const cs = c as Snap<BookmarksState['categories']>;
        return { loading: bs.loading || cs.loading, bookmarks: bs.data ?? (EMPTY as Bookmark[]), categories: cs.data ?? (EMPTY as BookmarksState['categories']) };
      }),
      add: (url) =>
        attempt(async () => {
          const b = await client.bookmarks.create({ url });
          await qc.invalidateQueries({ queryKey: qk.bookmarks });
          // the title and picture arrive later; a failed write may still have filled some columns
          void client.bookmarks.fillPreview(b).then(
            (written) => (written ? qc.invalidateQueries({ queryKey: qk.bookmarks }) : undefined),
            () => qc.invalidateQueries({ queryKey: qk.bookmarks }),
          );
          return b;
        }),
      setRead: (id, isRead) =>
        attempt(async () => {
          await client.bookmarks.setRead(id, isRead);
          await qc.invalidateQueries({ queryKey: qk.bookmarks });
        }),
      setCategory: (id, categoryId) =>
        attempt(async () => {
          await client.bookmarks.move(id, categoryId);
          await qc.invalidateQueries({ queryKey: qk.bookmarks });
        }),
      remove: (id) =>
        attempt(async () => {
          await client.bookmarks.delete(id);
          await qc.invalidateQueries({ queryKey: qk.bookmarks });
        }),
      createCategory: (name) =>
        attempt(async () => {
          const c = await client.bookmarks.createCategory(name);
          await qc.invalidateQueries({ queryKey: qk.bookmarks });
          return c;
        }),
      renameCategory: (id, name) =>
        attempt(async () => {
          await client.bookmarks.renameCategory(id, name);
          await qc.invalidateQueries({ queryKey: qk.bookmarks });
        }),
    },

    storage: {
      state: storageState,
      requestRestore: (id) =>
        attempt(async () => {
          await client.storage.requestRestore(id);
          await qc.invalidateQueries({ queryKey: qk.storage });
        }),
      syncRestores,
      heldCopyUri: (file) => localCopy(file),
      createFolder: (name, parentId) =>
        attempt(async () => {
          const f = await client.storage.createFolder(name, parentId);
          await qc.invalidateQueries({ queryKey: qk.storage });
          return f;
        }),
      renameFolder: (id, name) =>
        attempt(async () => {
          await client.storage.renameFolder(id, name);
          await qc.invalidateQueries({ queryKey: qk.storage });
        }),
      deleteFolder: (id) =>
        attempt(async () => {
          await client.storage.deleteFolder(id);
          await qc.invalidateQueries({ queryKey: qk.storage });
        }),
      upload: (file, folderId, opts) =>
        attempt(async () => {
          const signal = opts?.signal;
          const bytes = await readLocalFile(file.uri);
          // retain: the relay keeps the blob for its 48 hours instead of dropping it once every device has it
          const { transferId } = await client.files.send({ data: bytes, fileName: file.name, ...(file.mimeType ? { mimeType: file.mimeType } : {}), retain: true, ...(signal ? { signal } : {}) });
          // cancelled while the last bytes landed: nothing is filed and the relay copy goes
          if (signal?.aborted) {
            await dropRelayFile(transferId);
            throw new Error('aborted');
          }
          // the relay never sends a device its own upload back: keep a copy where openers and thumbnails look
          try {
            await writeReceivedFile(transferId, file.name, bytes);
          } catch (e) {
            // without this copy the file is gone once the relay's 48 hours are over: the upload has failed
            await dropRelayFile(transferId);
            throw e;
          }
          const row = await client.storage.addFile({ transferId, fileName: file.name, mimeType: file.mimeType, size: bytes.length, folderId });
          if (signal?.aborted) {
            // cancelled while the row was being created: take it back out
            try {
              await client.storage.deleteFile(row.id);
            } catch {
              // best effort
            }
            // the entry may still be there: its file must stay then (unsure counts as stored)
            if (!(await client.storage.isFileStored(transferId).catch(() => true))) await dropRelayFile(transferId);
            await qc.invalidateQueries({ queryKey: qk.storage });
            throw new Error('aborted');
          }
          held.set(row.id, transferId);
          await qc.invalidateQueries({ queryKey: qk.storage });
          return row;
        }),
      addExisting: (file, folderId) =>
        attempt(async () => {
          const row = await client.storage.addFile({ transferId: file.transferId, fileName: file.name, mimeType: file.mimeType, size: file.size, folderId });
          await qc.invalidateQueries({ queryKey: qk.storage });
          return row;
        }),
      moveFile: (id, folderId) =>
        attempt(async () => {
          await client.storage.moveFile(id, folderId);
          await qc.invalidateQueries({ queryKey: qk.storage });
        }),
      renameFile: (id, fileName) =>
        attempt(async () => {
          await client.storage.renameFile(id, fileName);
          await qc.invalidateQueries({ queryKey: qk.storage });
        }),
      deleteFile: (id) =>
        attempt(async () => {
          await client.storage.deleteFile(id);
          await qc.invalidateQueries({ queryKey: qk.storage });
        }),
    },

    notepad: {
      state: derive<NotepadState>([notepadQ], ([q]) => {
        const list = q as Snap<NotepadHead[]>;
        return { loading: list.loading, notes: list.data ?? (EMPTY as NotepadHead[]) };
      }),
      get: (id) => attempt(async () => (await client.notepad.get(id)) ?? null),
      create: (content) => notepadWrite(() => client.notepad.create(content)),
      update: (id, content) => notepadWrite(() => client.notepad.update(id, content)),
      remove: (id) =>
        attempt(async () => {
          await client.notepad.remove(id);
          qc.setQueryData<NotepadHead[]>(qk.notepadList, (list) => list?.filter((n) => n.id !== id));
          void qc.invalidateQueries({ queryKey: qk.notepad });
        }),
    },

    calendar: {
      state: calendarState,
      connectGoogle: () =>
        attempt(async () => {
          const redirect = Linking.createURL(GOOGLE_REDIRECT_PATH);
          const url = await client.calendar.startGoogleOAuth(redirect);
          const res = await WebBrowser.openAuthSessionAsync(url, redirect);
          if (res.type !== 'success') throw new TarryError('validation', t('errors.googleCancelled'));
          const status = parseUrlParams(res.url).status;
          if (status !== 'success') throw new TarryError('unknown', t('errors.googleFailed'));
          await Promise.all([qc.invalidateQueries({ queryKey: qk.google }), qc.invalidateQueries({ queryKey: qk.calendar })]);
        }),
      createEvent: (input) =>
        attempt(async () => {
          const res = await client.calendar.create({
            title: input.title,
            startAt: input.startAt,
            endAt: input.endAt,
            allDay: input.allDay,
            description: input.description ?? null,
            location: input.location ?? null,
            reminders: offsetsToSpec(input.reminderOffsetsMin),
            ...(input.calendarId ? { calendarId: input.calendarId } : {}),
          });
          await Promise.all([qc.invalidateQueries({ queryKey: qk.calendar }), invalidateReminders()]);
          return { event: res.event, plan: planOf(res.reminders) };
        }),
      updateEvent: (id, input) =>
        attempt(async () => {
          const fields = {
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.location !== undefined ? { location: input.location } : {}),
            ...(input.allDay !== undefined ? { allDay: input.allDay } : {}),
            ...(input.startAt !== undefined ? { startAt: input.startAt } : {}),
            ...(input.endAt !== undefined ? { endAt: input.endAt } : {}),
          };
          const event = Object.keys(fields).length > 0 ? await client.calendar.update(id, fields) : await requireEvent(id);
          let plan: PlanSummary | null = null;
          if (input.reminderOffsetsMin) plan = planOf(await applyExplicitReminders('event', id, event.start_at, input.reminderOffsetsMin));
          await Promise.all([qc.invalidateQueries({ queryKey: qk.calendar }), invalidateReminders()]);
          return { event, plan };
        }),
      deleteEvent: (id) =>
        attempt(async () => {
          await client.calendar.delete(id);
          await qc.invalidateQueries({ queryKey: qk.calendar });
        }),
      setCalendarSelected: (calendarId, selected) =>
        attempt(async () => {
          const undo = patchCalendar(calendarId, { selected });
          try {
            await client.calendar.setCalendarSelected(calendarId, selected);
          } catch (e) {
            undo();
            throw e;
          }
          await Promise.all([qc.invalidateQueries({ queryKey: qk.calendar }), qc.invalidateQueries({ queryKey: qk.google })]);
        }),
      setCalendarHidden: (calendarId, hidden) =>
        attempt(async () => {
          const undo = patchCalendar(calendarId, { hidden });
          try {
            await client.calendar.setCalendarHidden(calendarId, hidden);
          } catch (e) {
            undo();
            throw e;
          }
        }),
      syncNow: () =>
        attempt(async () => {
          await client.calendar.syncNow();
          await Promise.all([qc.invalidateQueries({ queryKey: qk.calendar }), qc.invalidateQueries({ queryKey: qk.google })]);
        }),
    },

    memory: {
      state: memoryStore,
      async load(query = '') {
        const q = query.trim();
        const core = coreState.getSnapshot();
        const request = ++memoryRequest;
        const set = (next: MemoryState) => {
          if (request === memoryRequest) memoryStore.set(next);
        };
        if (!core.hasCore || !core.online) return set({ status: 'offline', items: memoryStore.getSnapshot().items, query: q, error: null });
        if (core.memoryStatus !== 'ready' && core.memoryStatus !== 'starting') return set({ status: 'unavailable', items: [], query: q, error: null });
        set({ status: 'loading', items: memoryStore.getSnapshot().items, query: q, error: null });
        try {
          const pages = q ? await client.memory.search(q) : (await client.memory.list()).pages;
          set({ status: 'ready', items: pages.map(toItem), query: q, error: null });
        } catch (e) {
          if (e instanceof TarryError && e.code === 'core_offline') return set({ status: 'offline', items: [], query: q, error: null });
          set({ status: 'error', items: [], query: q, error: describeError(e) });
        }
      },
      remove: (path) =>
        attempt(async () => {
          await client.memory.delete(path);
          memoryStore.update((s) => ({ ...s, items: s.items.filter((i) => i.path !== path) }));
        }),
    },

    wiki: {
      state: wikiStore,
      async load() {
        const core = coreState.getSnapshot();
        const request = ++wikiRequest;
        const set = (next: WikiState) => {
          if (request === wikiRequest) wikiStore.set(next);
        };
        const prev = wikiStore.getSnapshot();
        if (!core.hasCore || !core.online) return set({ ...prev, status: 'offline', error: null });
        // the wiki does not need ai-memory: only the device's own switch gates it (the Core answers `memory_off` too)
        if (!core.memoryEnabled) return set(wikiEmpty('unavailable'));
        set({ ...prev, status: 'loading', error: null });
        try {
          const g = trimWikiGraph(await client.wiki.graph({ limit: WIKI_PHONE_NODES }), WIKI_PHONE_NODES);
          set({ status: 'ready', nodes: g.nodes, edges: g.edges, stats: g.stats, error: null });
        } catch (e) {
          const status = wikiFailure(e);
          if (status === 'offline') return set({ ...prev, status, error: null });
          if (status) return set(wikiEmpty(status));
          set({ ...prev, status: 'error', error: describeError(e) });
        }
      },
      page: (id) => attempt(() => client.wiki.page(id)),
      search: (query) => attempt(() => client.wiki.search(query)),
      forget: (id) =>
        attempt(async () => {
          await client.wiki.forget(id);
          wikiStore.update((s) => {
            const gone = s.nodes.find((n) => n.id === id);
            return {
              ...s,
              nodes: s.nodes.filter((n) => n.id !== id),
              edges: s.edges.filter((e) => e.from !== id && e.to !== id),
              stats: s.stats && gone ? (gone.kind === 'topic' ? { ...s.stats, topics: Math.max(0, s.stats.topics - 1) } : { ...s.stats, sources: Math.max(0, s.stats.sources - 1) }) : s.stats,
            };
          });
        }),
    },

    profile: {
      state: profileState,
      updateAgent: (input) =>
        attempt(async () => {
          if (input.name !== undefined) await client.profile.setName(input.name);
          if (input.presetId !== undefined) await client.profile.setPreset(input.presetId as never);
          await qc.invalidateQueries({ queryKey: qk.profile });
        }),
      updateDisplayName: (name) =>
        attempt(async () => {
          const id = await client.ctx.userId();
          const res = await supabase.from('profiles').update({ display_name: name.trim() }).eq('id', id);
          if (res.error) throw new TarryError('unknown', res.error.message, res.error);
          await qc.invalidateQueries({ queryKey: qk.profile });
        }),
      deleteAccount: (password) =>
        attempt(async () => {
          const email = authStore.getSnapshot().session?.email;
          if (!email) throw new TarryError('not_authenticated');
          // re-authentication: the password must match before the account is erased
          await client.auth.signInWithPassword(email, password);
          const { error } = await supabase.functions.invoke('delete-account', { body: { confirm: true } });
          if (error) throw error;
          const gone = signedInUser();
          await client.auth.signOut().catch(() => undefined);
          applySession(null);
          // only now: signed in, the app coming to the front would read the record and write a new one. On iOS the
          // store is the Keychain, which outlives even a reinstall. A failed removal does not undo the deletion.
          if (gone) await petKeeper.forget(gone).catch(() => undefined);
        }),
    },

    subscription: {
      state: derive([subscriptionQ], ([s]) => (s as Snap<ReturnType<typeof deriveSubscriptionStatus>>).data?.subscription ?? null),
    },

    support: createSupportPort(iap),

    pet,
    flags: client.flags,
  };
}

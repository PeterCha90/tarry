import { createClient } from '@supabase/supabase-js';
import { SHIPPED_FLAGS, type Database, type Language, type ReleaseFlags } from '@tarry/shared';
import { createAuthApi, type AuthApi } from './auth.js';
import { createBookmarksApi, type BookmarksApi } from './bookmarks.js';
import { createNotepadApi, type NotepadApi } from './notepad.js';
import { createStorageApi, type StorageApi } from './storage.js';
import { createCalendarApi, type CalendarApi } from './calendar.js';
import { createChatApi, type ChatApi } from './chat.js';
import { createDevicesApi, type DevicesApi } from './devices.js';
import { TarryError, toTarryError } from './errors.js';
import { createLanguageStore, deviceLocales as detectDeviceLocales, type LanguageStore } from './language.js';
import { createFetchRelayClient, createFilesApi, type FilesApi } from './files.js';
import { createJobsApi, type JobsApi } from './jobs.js';
import { LiveChatStore, createRowRefResolver } from './live/live-store.js';
import { createMemoryApi, type MemoryApi } from './memory.js';
import { createWikiApi, type WikiApi } from './wiki.js';
import { createPetApi, type PetApi } from './pet.js';
import { createProfileApi, type ProfileApi } from './profile.js';
import { createRealtimeHub, watchedTables, type RealtimeHub } from './realtime.js';
import { createRemindersApi, type RemindersApi } from './reminders.js';
import { createSubscriptionApi, type SubscriptionApi } from './subscription.js';
import { createTodosApi, type TodosApi } from './todos.js';
import type { AuthStorage, ClientContext, KeyStore, OAuthSupport, RelayClient, TarryDb } from './types.js';
import { uuidv4 } from './util.js';

export interface CreateTarryClientOptions {
  supabaseUrl: string;
  anonKey: string;
  /** Persists the auth session (localStorage wrapper / Expo SecureStore / Tauri store). */
  storage: AuthStorage;
  /** Device key custody (Tauri keychain / Expo SecureStore). */
  keyStore: KeyStore;
  /** Base URL of the Cloudflare file relay. */
  relayUrl: string;
  /** Inject the real relay client; defaults to a minimal fetch implementation against `relayUrl`. */
  relay?: RelayClient;
  fetch?: typeof fetch;
  /** Storage key of the auth session. */
  storageKey?: string;
  /** Web only: parse OAuth/magic-link tokens from the URL. Default false (apps handle deep links themselves). */
  detectSessionInUrl?: boolean;
  /** Start language for the client's own text (default: cached choice, else device language). */
  language?: Language;
  /** How far the release has come (default `SHIPPED_FLAGS`). Mock data and tests may pass `ALL_FLAGS`. */
  flags?: ReleaseFlags;
  /** Device language tags, best first. Default: `navigator.languages` / Intl. Expo apps pass expo-localization. */
  deviceLocales?: () => readonly string[];
  /** Test hooks. */
  now?: () => number;
  newId?: () => string;
  supabase?: TarryDb;
}

export interface TarryClient {
  readonly supabase: TarryDb;
  readonly keyStore: KeyStore;
  readonly ctx: ClientContext;
  readonly auth: AuthApi;
  readonly devices: DevicesApi;
  readonly jobs: JobsApi;
  readonly chat: ChatApi;
  readonly todos: TodosApi;
  readonly bookmarks: BookmarksApi;
  /** 저장소: per-user file drawer (folders + file entries naming relay transfers). */
  readonly storage: StorageApi;
  /** 메모장: the user's own Markdown notes, synced between devices (last write wins). */
  readonly notepad: NotepadApi;
  readonly calendar: CalendarApi;
  readonly reminders: RemindersApi;
  readonly profile: ProfileApi;
  /** The puppy's record on the server. Only with `flags.petSync`: screens go through `createPetKeeper`. */
  readonly pet: PetApi;
  readonly flags: ReleaseFlags;
  /**
   * Current app language (`get()`, `subscribe()`), cached in `storage` for the sign-in screens. Synced with
   * `profiles.locale` by `profile.getLanguage()` / `profile.setLanguage()`; `useLanguage()` wraps all of it.
   * Error / confirmation text produced by this client follows it (also `describeError(err, lang)`).
   */
  readonly language: LanguageStore;
  readonly memory: MemoryApi;
  /** The 기억 screen: the Core PC's wiki as a knowledge graph. */
  readonly wiki: WikiApi;
  readonly subscription: SubscriptionApi;
  readonly files: FilesApi;
  /** Private broadcast + Postgres Changes channels of the signed-in user. */
  readonly realtime: RealtimeHub;
  /** Streaming state fed by `realtime` (AG-UI envelopes -> text, tool calls, a2ui surfaces). */
  readonly live: LiveChatStore;
  /** Stops realtime and releases listeners. */
  dispose(): Promise<void>;
}

/** `client.pet` while `petSync` is off: production does not have the table or its functions, so nothing is asked of it. */
function petSyncOff(): PetApi {
  const off = () => Promise.reject(new TarryError('pet_sync_off'));
  return { get: off, care: off, share: off };
}

export function createTarryClient(options: CreateTarryClientOptions): TarryClient {
  const supabase: TarryDb =
    options.supabase ??
    createClient<Database>(options.supabaseUrl, options.anonKey, {
      auth: {
        storage: options.storage,
        // an explicit `undefined` would replace supabase-js's default key and reach the storage as the key
        ...(options.storageKey ? { storageKey: options.storageKey } : {}),
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: options.detectSessionInUrl ?? false,
      },
      global: options.fetch ? { fetch: options.fetch } : undefined,
    });

  const languageStore = createLanguageStore({
    storage: options.storage,
    storageKey: `${options.storageKey ?? 'tarry'}.language`,
    deviceLocales: options.deviceLocales ?? detectDeviceLocales,
    ...(options.language ? { initial: options.language } : {}),
  });
  void languageStore.hydrate();

  const userId = async (): Promise<string> => {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw toTarryError(error);
    const id = data.session?.user.id;
    if (!id) throw new TarryError('not_authenticated');
    return id;
  };

  // relay token cache (edge function `relay-token`, short-lived HMAC token)
  let relayToken: { token: string; exp: number } | null = null;
  const getRelayToken = async (): Promise<string> => {
    const now = (options.now ?? Date.now)();
    if (relayToken && relayToken.exp - 30_000 > now) return relayToken.token;
    const key = await options.keyStore.getDeviceKey();
    const { data, error } = await supabase.functions.invoke('relay-token', {
      body: key?.deviceId ? { device_id: key.deviceId } : {},
    });
    if (error) throw toTarryError(error);
    const d = data as { token?: unknown; expires_at?: unknown } | null;
    if (typeof d?.token !== 'string') throw new TarryError('relay_unavailable', 'relay-token returned no token');
    const exp = typeof d.expires_at === 'string' ? Date.parse(d.expires_at) : now + 5 * 60_000;
    relayToken = { token: d.token, exp };
    return d.token;
  };

  const relay =
    options.relay ??
    (options.relayUrl
      ? createFetchRelayClient({ relayUrl: options.relayUrl, getToken: getRelayToken, fetch: options.fetch })
      : null);

  // Google / Apple sign-in: the browser hands back a one-time code, which only the client that asked can redeem
  const oauth: OAuthSupport | undefined = options.supabaseUrl
    ? {
        createFlowClient: () =>
          createClient<Database>(options.supabaseUrl, options.anonKey, {
            auth: {
              flowType: 'pkce',
              // memory only; also keeps it apart from the main client's storage key
              persistSession: false,
              storageKey: `${options.storageKey ?? 'tarry'}.oauth`,
              autoRefreshToken: false,
              detectSessionInUrl: false,
            },
            global: options.fetch ? { fetch: options.fetch } : undefined,
          }),
        async providerEnabled(provider) {
          try {
            const res = await Promise.race([
              (options.fetch ?? fetch)(`${options.supabaseUrl.replace(/\/+$/, '')}/auth/v1/settings`, {
                headers: { apikey: options.anonKey },
              }),
              new Promise<null>((r) => setTimeout(() => r(null), 4_000)),
            ]);
            if (!res?.ok) return null;
            const on = ((await res.json()) as { external?: Record<string, unknown> } | null)?.external?.[provider];
            return typeof on === 'boolean' ? on : null;
          } catch {
            return null;
          }
        },
      }
    : undefined;

  const ctx: ClientContext = {
    supabase,
    keyStore: options.keyStore,
    relay,
    relayUrl: options.relayUrl,
    userId,
    newId: options.newId ?? uuidv4,
    now: options.now ?? Date.now,
    language: () => languageStore.get(),
    languageStore,
    deviceLocales: options.deviceLocales ?? detectDeviceLocales,
    ...(oauth ? { oauth } : {}),
  };

  const auth = createAuthApi(ctx);
  const devices = createDevicesApi(ctx);
  const jobs = createJobsApi(ctx);
  const reminders = createRemindersApi(ctx);
  const chat = createChatApi(ctx, jobs);
  const todos = createTodosApi(ctx, reminders);
  const bookmarks = createBookmarksApi(ctx);
  const storage = createStorageApi(ctx);
  const notepad = createNotepadApi(ctx);
  const calendar = createCalendarApi(ctx, reminders);
  const profile = createProfileApi(ctx);
  const flags = options.flags ?? SHIPPED_FLAGS;
  const pet = flags.petSync ? createPetApi(ctx) : petSyncOff();
  const memory = createMemoryApi(ctx, jobs);
  const wiki = createWikiApi(ctx, jobs);
  const subscription = createSubscriptionApi(ctx);
  const files = createFilesApi(ctx);

  const live = new LiveChatStore({
    language: () => languageStore.get(),
    resolveRef: createRowRefResolver(async (table, id) => {
      // table comes from a server broadcast: only ever read, and PostgREST + RLS bound what is returned
      if (!/^[a-z][a-z0-9_]{0,62}$/.test(table)) return null;
      const { data } = await (supabase as unknown as { from(t: string): { select(c: string): { eq(c: string, v: string): { maybeSingle(): Promise<{ data: Record<string, unknown> | null }> } } } })
        .from(table)
        .select('*')
        .eq('id', id)
        .maybeSingle();
      return data;
    }),
  });
  const realtime = createRealtimeHub(supabase, userId, { tables: watchedTables(flags) });
  const removeLiveListener = realtime.addListener({ onAgui: (p) => live.ingest(p) });

  return {
    supabase,
    keyStore: options.keyStore,
    ctx,
    auth,
    devices,
    jobs,
    chat,
    todos,
    bookmarks,
    storage,
    notepad,
    calendar,
    reminders,
    profile,
    pet,
    flags,
    language: languageStore,
    memory,
    wiki,
    subscription,
    files,
    realtime,
    live,
    async dispose() {
      removeLiveListener();
      await realtime.stop();
      live.dispose();
    },
  };
}

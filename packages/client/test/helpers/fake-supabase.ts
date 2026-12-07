import { vi } from 'vitest';
import { generateKeyPair } from '@tarry/shared';
import type { ClientContext, DeviceKeyRecord, KeyStore, TarryDb } from '../../src/types.js';
import { createLanguageStore } from '../../src/language.js';

export interface Op {
  m: string;
  a: unknown[];
}
export interface Call {
  kind: 'from' | 'rpc' | 'invoke';
  /** table name, rpc name or function name */
  name: string;
  ops: Op[];
}
export interface Reply {
  data?: unknown;
  error?: { message: string; code?: string } | null;
}
export type Handler = (call: Call) => Reply | undefined | Promise<Reply | undefined>;

/** Finds the first op named `m` in a call. */
export const op = (call: Call, m: string): unknown[] | undefined => call.ops.find((o) => o.m === m)?.a;

function builder(call: Call, handler: Handler): unknown {
  const proxy: unknown = new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === 'then') {
        return (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
          Promise.resolve()
            .then(() => handler(call))
            .then((r) => ({ data: r?.data ?? null, error: r?.error ?? null }))
            .then(resolve, reject);
      }
      return (...a: unknown[]) => {
        call.ops.push({ m: String(prop), a });
        return proxy;
      };
    },
  });
  return proxy;
}

export interface FakeChannel {
  topic: string;
  config: unknown;
  handlers: { type: string; filter: Record<string, unknown>; cb: (p: unknown) => void }[];
  statusCb: ((s: string, err?: Error) => void) | null;
}

export interface FakeSupabase {
  client: TarryDb;
  calls: Call[];
  channels: FakeChannel[];
  removed: FakeChannel[];
  auth: Record<string, ReturnType<typeof vi.fn>>;
  storage: { upload: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>; getPublicUrl: ReturnType<typeof vi.fn> };
  setAuth: ReturnType<typeof vi.fn>;
  /** Emulates the server confirming the subscription of every channel. */
  subscribeAll(status?: string): void;
}

export function fakeSupabase(handler: Handler = () => undefined, userId: string | null = 'user-1'): FakeSupabase {
  const calls: Call[] = [];
  const channels: FakeChannel[] = [];
  const removed: FakeChannel[] = [];
  const mk = (kind: Call['kind'], name: string, first?: Op): unknown => {
    const call: Call = { kind, name, ops: first ? [first] : [] };
    calls.push(call);
    return builder(call, handler);
  };

  const auth = {
    getSession: vi.fn(async () => ({
      data: { session: userId ? { user: { id: userId }, access_token: 'tok' } : null },
      error: null,
    })),
    signUp: vi.fn(),
    signInWithPassword: vi.fn(),
    signInWithOtp: vi.fn(),
    verifyOtp: vi.fn(),
    signOut: vi.fn(async () => ({ error: null })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
  };
  const storage = {
    upload: vi.fn(async () => ({ data: { path: 'x' }, error: null })),
    remove: vi.fn(async () => ({ data: [], error: null })),
    getPublicUrl: vi.fn((p: string) => ({ data: { publicUrl: `http://storage/${p}` } })),
  };
  const setAuth = vi.fn(async () => undefined);

  const client = {
    from: (table: string) => mk('from', table),
    rpc: (name: string, args: unknown) => mk('rpc', name, { m: 'args', a: [args] }),
    functions: { invoke: (name: string, opts: unknown) => mk('invoke', name, { m: 'opts', a: [opts] }) },
    auth,
    storage: { from: () => storage },
    realtime: { setAuth },
    channel: (topic: string, config?: unknown) => {
      const ch: FakeChannel = { topic, config, handlers: [], statusCb: null };
      channels.push(ch);
      const api: Record<string, unknown> = {
        on: (type: string, filter: Record<string, unknown>, cb: (p: unknown) => void) => {
          ch.handlers.push({ type, filter, cb });
          return api;
        },
        subscribe: (cb: (s: string, err?: Error) => void) => {
          ch.statusCb = cb;
          return api;
        },
        __ch: ch,
      };
      return api;
    },
    removeChannel: vi.fn(async (api: { __ch: FakeChannel }) => {
      removed.push(api.__ch);
      return 'ok';
    }),
  };

  return {
    client: client as unknown as TarryDb,
    calls,
    channels,
    removed,
    auth,
    storage,
    setAuth,
    subscribeAll(status = 'SUBSCRIBED') {
      for (const c of channels) c.statusCb?.(status);
    },
  };
}

export function memoryKeyStore(initial: DeviceKeyRecord | null = null): KeyStore & { record: DeviceKeyRecord | null } {
  const store = {
    record: initial,
    async getDeviceKey() {
      return store.record;
    },
    async setDeviceKey(r: DeviceKeyRecord) {
      store.record = r;
    },
  };
  return store;
}

export function registeredKeyStore(deviceId = 'device-1') {
  const kp = generateKeyPair();
  return memoryKeyStore({ deviceId, secretKey: kp.secretKey, publicKey: kp.publicKey });
}

let counter = 0;
export function makeCtx(
  fake: FakeSupabase,
  over: Partial<ClientContext> & { keyStore?: KeyStore } = {},
): ClientContext {
  const languageStore = createLanguageStore({ initial: 'ko', deviceLocales: () => ['ko-KR'] });
  return {
    supabase: fake.client,
    keyStore: over.keyStore ?? registeredKeyStore(),
    relay: null,
    relayUrl: 'http://relay.test',
    userId: async () => 'user-1',
    newId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
    now: () => Date.parse('2026-12-05T12:00:00.000Z'),
    language: () => languageStore.get(),
    languageStore,
    deviceLocales: () => ['ko-KR'],
    ...over,
  };
}

/** The wiring of registration, the AI switch and the tray, on the real live client over a fake SDK. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TarryError } from '@tarry/client';
import { SHIPPED_FLAGS, type Device, type ReleaseFlags } from '@tarry/shared';
import { createBrowserNative, type RuntimeEvent } from '../../native/bridge';
import { qk } from '@tarry/client/react';
import { createLiveClient, type LiveHandle } from './liveClient';

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ channel: () => ({ on: () => ({ subscribe: () => undefined }) }), removeAllChannels: async () => undefined }),
}));

const row = (over: Partial<Device> = {}) => ({ id: 'pc1', type: 'pc', is_core: false, revoked_at: null, ...over }) as Device;

let handle: LiveHandle | null = null;
afterEach(() => handle?.dispose());

function setup(opts: { relayUrl?: string; fetch?: typeof fetch; flags?: ReleaseFlags } = {}) {
  let devices: Device[] = [];
  let session: unknown = { user: { id: 'u1', email: 'a@b.co' }, access_token: 'a', refresh_token: 'r' };
  const listeners: ((event: string, s: unknown) => void)[] = [];
  const query: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'not', 'gte', 'order', 'limit']) query[m] = () => query;
  query.then = (done: (v: unknown) => unknown) => done({ data: [], error: null });
  const signOut = vi.fn(async () => {
    session = null;
    listeners.forEach((l) => l('SIGNED_OUT', null));
    return { error: null };
  });
  const authSignOut = vi.fn(async () => void (await signOut()));
  const rpc = vi.fn(async () => ({ data: null, error: { message: 'no server' } }));
  const from = vi.fn((_table: string) => query);
  const pet = { get: vi.fn(async () => null), care: vi.fn(), share: vi.fn() };
  const sdk = {
    flags: opts.flags ?? SHIPPED_FLAGS,
    pet,
    ctx: { userId: async () => 'u1' },
    supabase: { auth: { getSession: async () => ({ data: { session } }), signOut }, from, rpc, functions: { invoke: async () => ({ data: { token: 't' }, error: null }) } },
    auth: {
      getSession: async () => session,
      signOut: authSignOut,
      onAuthStateChange: (cb: (typeof listeners)[number]) => (listeners.push(cb), () => undefined),
    },
    devices: {
      list: vi.fn(async () => devices.filter((d) => !d.revoked_at)),
      ensureRegistered: vi.fn(async () => {
        devices = [row()];
        return { device: devices[0]!, created: true };
      }),
      setCore: vi.fn(async (_id: string, on: boolean) => (devices = [row({ is_core: on })])[0]!),
      signOutDevice: vi.fn(async () => (devices = [])),
      heartbeat: async () => '',
    },
    live: { getSnapshot: () => ({ runs: {}, order: [], shared: { availableEngines: [], queueLength: 0, engine: null } }), subscribe: () => () => undefined },
    realtime: { addListener: () => () => undefined },
    files: { listTransfers: async () => [] },
    chat: { removeAttachment: vi.fn(async () => undefined), deleteMessage: vi.fn(async () => undefined) },
    storage: {
      // the server's list stops at 1000 rows: an entry past that is only found by asking for its transfer
      listFiles: vi.fn(async () => Array.from({ length: 1000 }, (_, i) => ({ transfer_id: `other-${i}` }))),
      isFileStored: vi.fn(async (_transferId: string) => false),
      addFile: vi.fn(async () => undefined),
    },
    dispose: async () => undefined,
  };
  const map = new Map<string, string>();
  const setTrayCoreVisible = vi.fn(async () => undefined);
  let runtimeEvent: (e: RuntimeEvent) => void = () => undefined;
  const native = {
    ...createBrowserNative(),
    setTrayCoreVisible,
    runtimeStart: vi.fn(async () => undefined),
    memoryStart: vi.fn(async () => ({ status: 'unavailable' as const, port: null, mcpUrl: null, binary: null, message: null })),
    memoryStop: vi.fn(async () => ({ status: 'off' as const, port: null, mcpUrl: null, binary: null, message: null })),
    onRuntimeEvent: async (cb: typeof runtimeEvent) => ((runtimeEvent = cb), () => undefined),
  };
  handle = createLiveClient({
    env: { supabaseUrl: 'http://supabase.test', anonKey: 'k', relayUrl: opts.relayUrl ?? '' },
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    native,
    storage: { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) },
    sdk: sdk as never,
  });
  const client = handle.client;
  // the screens would be subscribed
  client.core.subscribe(() => undefined);
  client.devices.subscribe(() => undefined);
  const switchTo = (id: string) => {
    session = { user: { id, email: `${id}@b.co` }, access_token: 'a', refresh_token: 'r' };
    listeners.forEach((l) => l('SIGNED_IN', session));
  };
  const signInAgain = () => {
    session = { user: { id: 'u1', email: 'a@b.co' }, access_token: 'a', refresh_token: 'r' };
    listeners.forEach((l) => l('SIGNED_IN', session));
  };
  return { client, sdk, rpc, from, map, native, signInAgain, switchTo, emit: (e: RuntimeEvent) => runtimeEvent(e), runtime: handle.runtime, signOut, setTrayCoreVisible, setDevices: (d: Device[]) => (devices = d), qc: handle.queryClient };
}

describe('live client without a Core', () => {
  it('registers after sign-in, then switches AI on and off with the tray following', async () => {
    const s = setup();
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    await vi.waitFor(() => expect(s.client.core.getSnapshot().aiEnabled).toBe(false));
    expect(s.client.devices.getSnapshot().thisDeviceId).toBe('pc1');
    expect(s.sdk.devices.ensureRegistered).toHaveBeenCalledTimes(1);
    expect(s.map.get('tarry.onboarding.inProgress')).toBe('1');
    expect(s.setTrayCoreVisible).toHaveBeenLastCalledWith(false);
    expect(s.signOut).not.toHaveBeenCalled();

    await s.client.core.turnOnAi();
    await vi.waitFor(() => expect(s.setTrayCoreVisible).toHaveBeenLastCalledWith(true));
    expect(s.client.core.getSnapshot()).toMatchObject({ aiEnabled: true, isThisDeviceCore: true });
    expect(s.map.get('tarry.pc.aiEnabled.u1')).toBe('1');
    expect(s.native.runtimeStart).toHaveBeenCalled();

    await s.client.core.turnOffAi();
    await vi.waitFor(() => expect(s.setTrayCoreVisible).toHaveBeenLastCalledWith(false));
    expect(s.client.core.getSnapshot().aiEnabled).toBe(false);
  });

  it('signs out here when another device signed this one out', async () => {
    const s = setup();
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    s.setDevices([]);
    await s.qc.invalidateQueries();
    await vi.waitFor(() => expect(s.client.auth.getSnapshot().status).toBe('signedOut'));
    expect(s.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(s.map.has('tarry.pc.deviceId')).toBe(false);
  });

  it('signs out once when this PC removes itself', async () => {
    const s = setup();
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    await s.client.devices.signOutDevice('pc1');
    expect(s.sdk.devices.signOutDevice).toHaveBeenCalledWith('pc1');
    expect(s.signOut).toHaveBeenCalledTimes(1);
    expect(s.client.auth.getSnapshot().status).toBe('signedOut');
  });

  it('does not restart a sidecar that left because AI was turned off', async () => {
    const s = setup();
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    // the wizard is done, so the app starts the Core sidecar by itself
    s.map.delete('tarry.onboarding.inProgress');
    await s.client.core.turnOnAi();
    await vi.waitFor(() => expect(s.native.runtimeStart).toHaveBeenCalledTimes(1));
    // the sidecar notices the demotion before this window's device list does
    s.emit({ kind: 'status', status: { type: 'revoked', reason: 'not_core', deviceId: 'pc1' } });
    await new Promise((r) => setTimeout(r, 50));
    expect(s.runtime.getSnapshot().phase).toBe('stopped');
    expect(s.native.runtimeStart).toHaveBeenCalledTimes(1);
    expect(s.signOut).not.toHaveBeenCalled();
  });

  it('keeps the error code when the server refuses to turn AI on', async () => {
    const s = setup();
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    s.sdk.devices.setCore.mockRejectedValueOnce(new TarryError('core_device_exists', 'raw server text'));
    const error: unknown = await s.client.core.turnOnAi().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TarryError);
    expect(error).toMatchObject({ code: 'core_device_exists' });
    // the message is for the person, not the server's
    expect((error as Error).message).not.toBe('raw server text');
  });

  /** This PC as the account's device with memory switched on; the wizard is done. */
  async function withMemory() {
    const s = setup();
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    s.map.delete('tarry.onboarding.inProgress');
    s.sdk.devices.setCore.mockImplementation(async (_id: string, on: boolean) => {
      const next = row({ is_core: on, memory_enabled: true });
      s.setDevices([next]);
      return next;
    });
    await s.client.core.turnOnAi();
    await vi.waitFor(() => expect(s.native.runtimeStart).toHaveBeenCalled());
    return s;
  }

  it('stops ai-memory when AI is turned off and starts it again when turned on', async () => {
    const s = await withMemory();
    expect(s.native.memoryStart).toHaveBeenCalledTimes(1);
    expect(s.native.memoryStop).not.toHaveBeenCalled();

    await s.client.core.turnOffAi();
    await vi.waitFor(() => expect(s.native.memoryStop).toHaveBeenCalledTimes(1));

    await s.client.core.turnOnAi();
    await vi.waitFor(() => expect(s.native.memoryStart).toHaveBeenCalledTimes(2));
  });

  it('stops ai-memory when the server says this PC is no longer the Core', async () => {
    const s = await withMemory();
    s.setDevices([row({ memory_enabled: true })]);
    await s.qc.invalidateQueries();
    await vi.waitFor(() => expect(s.native.memoryStop).toHaveBeenCalledTimes(1));
    expect(s.signOut).not.toHaveBeenCalled();
  });

  it('leaves ai-memory off at launch when AI is not on for this PC', async () => {
    const s = setup();
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    s.map.delete('tarry.onboarding.inProgress');
    await s.qc.invalidateQueries();
    await new Promise((r) => setTimeout(r, 50));
    expect(s.native.memoryStart).not.toHaveBeenCalled();
  });

  it('keeps AI on, the sidecar running and ai-memory up when the server refuses to turn it off', async () => {
    const s = await withMemory();
    s.emit({ kind: 'status', status: { type: 'ready', port: 1, controlToken: 'x' } });
    s.sdk.devices.setCore.mockRejectedValueOnce(new Error('offline'));
    await expect(s.client.core.turnOffAi()).rejects.toThrow('offline');
    expect(s.client.core.getSnapshot().aiEnabled).toBe(true);
    await vi.waitFor(() => expect(s.native.runtimeStart).toHaveBeenCalledTimes(2));
    expect(s.native.memoryStop).not.toHaveBeenCalled();
  });

  it('shows AI on with the runtime in error when the sidecar does not start', async () => {
    const s = setup();
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    s.native.runtimeStart.mockRejectedValue(new Error('no binary'));
    await s.client.core.turnOnAi();
    await vi.waitFor(() => expect(s.runtime.getSnapshot()).toMatchObject({ phase: 'error', error: 'no binary' }));
    expect(s.client.core.getSnapshot()).toMatchObject({ aiEnabled: true, isThisDeviceCore: true });
  });

  describe('signing out', () => {
    it('turns AI off first on the PC that runs it', async () => {
      const s = await withMemory();
      s.sdk.devices.setCore.mockClear();
      await s.client.auth.signOut();
      expect(s.sdk.devices.setCore).toHaveBeenCalledWith('pc1', false);
      expect(s.sdk.devices.setCore.mock.invocationCallOrder[0]!).toBeLessThan(s.sdk.auth.signOut.mock.invocationCallOrder[0]!);
      expect(s.native.memoryStop).toHaveBeenCalled();
      expect(s.client.auth.getSnapshot().status).toBe('signedOut');
      expect(s.native.runtimeStart).toHaveBeenCalledTimes(1);
    });

    it('leaves AI alone on a PC that does not run it', async () => {
      const s = setup();
      await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
      await s.client.auth.signOut();
      expect(s.sdk.devices.setCore).not.toHaveBeenCalled();
      expect(s.sdk.auth.signOut).toHaveBeenCalledTimes(1);
    });

    it('still signs out, without restarting the sidecar, when turning off fails', async () => {
      const s = await withMemory();
      s.emit({ kind: 'status', status: { type: 'ready', port: 1, controlToken: 'x' } });
      s.sdk.devices.setCore.mockRejectedValueOnce(new Error('offline'));
      await s.client.auth.signOut();
      expect(s.client.auth.getSnapshot().status).toBe('signedOut');
      expect(s.native.runtimeStart).toHaveBeenCalledTimes(1);
      expect(s.native.memoryStop).toHaveBeenCalled();

      // the stop made on the way out does not keep the next sign-in from starting the runtime
      s.signInAgain();
      await vi.waitFor(() => expect(s.native.runtimeStart).toHaveBeenCalledTimes(2));
    });

    it('is not held up by an ai-memory stop that never answers', async () => {
      const s = await withMemory();
      s.native.memoryStop.mockImplementation(() => new Promise<never>(() => undefined));
      vi.useFakeTimers();
      try {
        void s.client.auth.signOut();
        await vi.advanceTimersByTimeAsync(3000);
        expect(s.native.memoryStop).toHaveBeenCalled();
        expect(s.sdk.auth.signOut).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('waits no longer than 3 seconds for the server, and a late refusal does not restart anything', async () => {
      const s = await withMemory();
      s.emit({ kind: 'status', status: { type: 'ready', port: 1, controlToken: 'x' } });
      let refuse: (e: Error) => void = () => undefined;
      s.sdk.devices.setCore.mockImplementationOnce(() => new Promise<Device>((_ok, no) => (refuse = no)));
      vi.useFakeTimers();
      try {
        const done = s.client.auth.signOut();
        await vi.advanceTimersByTimeAsync(2999);
        expect(s.sdk.auth.signOut).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1000);
        await done;
        expect(s.sdk.auth.signOut).toHaveBeenCalledTimes(1);
        refuse(new Error('offline'));
        await vi.advanceTimersByTimeAsync(1000);
        expect(s.native.runtimeStart).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('leaves no timer behind when the server answers in time', async () => {
      const s = await withMemory();
      const clear = vi.spyOn(globalThis, 'clearTimeout');
      const set = vi.spyOn(globalThis, 'setTimeout');
      try {
        await s.client.auth.signOut();
        const i = set.mock.calls.findIndex((c) => c[1] === 3000);
        expect(i).toBeGreaterThanOrEqual(0);
        expect(clear).toHaveBeenCalledWith(set.mock.results[i]!.value);
      } finally {
        clear.mockRestore();
        set.mockRestore();
      }
    });
  });

  /** A live client with a relay that records its DELETEs; the chat page in the cache holds the note `m1`. */
  async function withRelay() {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}', { status: 200 }));
    const s = setup({ relayUrl: 'http://relay.test', fetch: fetchImpl as typeof fetch });
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    s.qc.setQueryData(['tarry', 'chat', 'pc', 'c1'], { messages: [{ id: 'm1', attachment_transfer_ids: ['t1'] }], surfaces: [], transfers: new Map() });
    const deletes = () => fetchImpl.mock.calls.filter(([, init]) => init?.method === 'DELETE').length;
    return { ...s, deletes };
  }
  const file = { id: 't1', name: 'a.pdf', size: 1, mime: null };

  it.each([
    ['attachment', (s: Awaited<ReturnType<typeof withRelay>>) => s.client.chat.deleteAttachment('m1', file)],
    ['message', (s: Awaited<ReturnType<typeof withRelay>>) => s.client.chat.deleteMessage('m1')],
  ])('deleting a %s keeps the relay copy of a stored file, and drops it otherwise', async (_what, remove) => {
    const stored = await withRelay();
    stored.sdk.storage.isFileStored.mockResolvedValue(true);
    await remove(stored);
    expect(stored.sdk.storage.isFileStored).toHaveBeenCalledWith('t1');
    expect(stored.deletes()).toBe(0);
    handle?.dispose();

    const unheld = await withRelay();
    await remove(unheld);
    expect(unheld.deletes()).toBe(1);
  });

  it('deletes nothing when the drawer check is not answered', async () => {
    const s = await withRelay();
    s.sdk.storage.isFileStored.mockRejectedValue(new Error('offline'));
    await expect(s.client.chat.deleteAttachment('m1', file)).rejects.toThrow('offline');
    expect(s.sdk.chat.removeAttachment).not.toHaveBeenCalled();
    await s.client.chat.deleteMessage('m1');
    expect(s.deletes()).toBe(0);
  });
});

describe('live client, fetching files', () => {
  const stored = (transfer_id: string, over: Record<string, unknown> = {}) => ({ id: 'f1', transfer_id, origin_transfer_id: null, file_name: 'a.bin', mime_type: null, size: 3, restore_requested_at: null, ...over });
  const ref = { id: 'T1', name: 'a.bin', size: 3, mime: null };
  const LATER = '파일이 있는 기기에서 태리를 열면 가져와요';

  /** A relay that has only the transfers of `held`; one storage row, pointing at `row()`. */
  async function withFiles(held: string[] = [], row: Record<string, unknown> | null = stored('T1')) {
    const onRelay = new Set(held);
    const fetchImpl = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      const id = /\/files\/([^/?]+)/.exec(String(url))?.[1] ?? '';
      return onRelay.has(id) ? new Response(new Uint8Array([1, 2, 3]), { status: 200 }) : new Response(JSON.stringify({ error: 'expired' }), { status: 410 });
    });
    const s = setup({ relayUrl: 'http://relay.test', fetch: fetchImpl as typeof fetch });
    let current = row;
    s.sdk.storage.listFiles.mockImplementation((async () => (current ? [current] : [])) as never);
    const requestRestore = vi.fn(async (_id: string) => undefined);
    Object.assign(s.sdk.storage, { requestRestore, listFolders: async () => [] });
    const save = vi.spyOn(s.native, 'saveAttachment');
    const keep = vi.spyOn(s.native, 'keepAttachment');
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    const moveTo = async (next: Record<string, unknown>) => {
      current = next;
      await s.qc.invalidateQueries();
    };
    return { ...s, onRelay, requestRestore, save, keep, moveTo, set: (next: Record<string, unknown>) => (current = next) };
  }

  it('keeps a fetched copy', async () => {
    const s = await withFiles(['T1'], null);
    const got = await s.client.chat.fetchAttachment(ref);
    expect(Array.from(got.bytes)).toEqual([1, 2, 3]);
    expect(s.save).toHaveBeenCalledWith('T1', 'a.bin', got.bytes);
    // a plain chat attachment is not a file to keep for good
    expect(s.keep).not.toHaveBeenCalled();
  });

  it('still answers when the copy cannot be saved', async () => {
    const s = await withFiles(['T1'], null);
    s.save.mockRejectedValueOnce(new Error('disk full'));
    await expect(s.client.chat.fetchAttachment(ref)).resolves.toMatchObject({ name: 'a.bin' });
  });

  it('marks the fetched copy of a stored file', async () => {
    const s = await withFiles(['T1']);
    await s.client.chat.fetchAttachment(ref);
    expect(s.keep).toHaveBeenCalledWith('T1');
  });

  it('asks for a storage file only on an explicit open', async () => {
    const s = await withFiles();
    await expect(s.client.chat.fetchAttachment(ref)).rejects.toThrow();
    expect(s.requestRestore).not.toHaveBeenCalled();

    s.onRelay.add('T2');
    vi.useFakeTimers();
    try {
      const got = s.client.chat.fetchAttachment(ref, { restore: true });
      await vi.advanceTimersByTimeAsync(3000);
      s.set(stored('T2'));
      await vi.advanceTimersByTimeAsync(3000);
      expect(Array.from((await got).bytes)).toEqual([1, 2, 3]);
      expect(s.requestRestore).toHaveBeenCalledTimes(1);
      expect(s.requestRestore).toHaveBeenCalledWith('f1');
      expect(s.save).toHaveBeenCalledWith('T2', 'a.bin', expect.anything());
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks once when the same file is opened twice at once', async () => {
    const s = await withFiles();
    s.onRelay.add('T2');
    vi.useFakeTimers();
    try {
      const both = Promise.all([s.client.chat.fetchAttachment(ref, { restore: true }), s.client.chat.fetchAttachment(ref, { restore: true })]);
      await vi.advanceTimersByTimeAsync(3000);
      s.set(stored('T2'));
      await vi.advanceTimersByTimeAsync(3000);
      expect((await both).map((f) => Array.from(f.bytes))).toEqual([
        [1, 2, 3],
        [1, 2, 3],
      ]);
      expect(s.requestRestore).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not call a file this PC holds under an older id one to fetch', async () => {
    const s = await withFiles([], stored('T2', { origin_transfer_id: 'T1', restore_requested_at: '2027-01-02T00:00:00Z' }));
    await s.native.saveAttachment('T1', 'a.bin', new Uint8Array([1, 2, 3]));
    const off = s.client.storage.subscribe(() => undefined);
    await vi.waitFor(() => expect(s.client.storage.getSnapshot().files).toHaveLength(1));
    await s.client.chat.fetchAttachment({ ...ref, id: 'T2' });
    expect(s.client.storage.getSnapshot().fetching).toEqual([]);
    off();
  });

  it('says it will arrive later when no device answers in 20 seconds', async () => {
    const s = await withFiles();
    vi.useFakeTimers();
    try {
      let message = '';
      void s.client.chat.fetchAttachment(ref, { restore: true }).catch((e: Error) => (message = e.message));
      await vi.advanceTimersByTimeAsync(19_000);
      expect(message).toBe('');
      await vi.advanceTimersByTimeAsync(1000);
      expect(message).toBe(LATER);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads a copy kept under an older id', async () => {
    const s = await withFiles(['T1']);
    await s.client.chat.fetchAttachment(ref);
    await s.moveTo(stored('T9'));
    s.save.mockClear();
    const got = await s.client.chat.fetchAttachment({ ...ref, id: 'T9' });
    expect(Array.from(got.bytes)).toEqual([1, 2, 3]);
    expect(s.save).toHaveBeenCalledWith('T9', 'a.bin', got.bytes);
    expect(s.keep).toHaveBeenCalledWith('T9');
  });

  it('opens a chat file through its row after the transfer moved on', async () => {
    const s = await withFiles(['T5'], stored('T5', { origin_transfer_id: 'T1' }));
    const got = await s.client.chat.fetchAttachment(ref, { restore: true });
    expect(Array.from(got.bytes)).toEqual([1, 2, 3]);
    expect(s.save).toHaveBeenCalledWith('T5', 'a.bin', got.bytes);
  });

  it('lists the files with a pending request', async () => {
    const s = await withFiles([], stored('T1', { restore_requested_at: '2027-01-02T00:00:00Z' }));
    const off = s.client.storage.subscribe(() => undefined);
    await vi.waitFor(() => expect(s.client.storage.getSnapshot().fetching).toEqual(['f1']));
    off();
  });

  it('names a chat file by its row once its transfer is gone', async () => {
    const s = await withFiles([], stored('T5', { origin_transfer_id: 'T1' }));
    Object.assign(s.sdk.chat, {
      listMessages: async () => ({ messages: [{ id: 'm1', role: 'user', content: '', status: 'complete', surface_ids: [], attachment_transfer_ids: ['T1'], created_at: '2027-01-01T00:00:00Z' }] }),
      listSurfaces: async () => [],
    });
    Object.assign(s.sdk, { jobs: { listRecent: async () => [] } });
    const store = s.client.chat.messages('c1');
    const off = store.subscribe(() => undefined);
    await vi.waitFor(() => expect(store.getSnapshot().messages[0]?.attachments).toEqual([{ id: 'T1', name: 'a.bin', size: 3, mime: null }]));
    off();
  });

  it('marks a file uploaded into storage', async () => {
    const s = await withFiles([], null);
    Object.assign(s.sdk.files, { send: async () => ({ transferId: 't9' }) });
    s.sdk.storage.addFile.mockResolvedValue({ id: 'f9', transfer_id: 't9' } as never);
    await s.client.storage.upload(new File(['x'], 'a.txt'), null);
    expect(s.keep).toHaveBeenCalledWith('t9');
  });
});

describe('live client, an upload whose entry could not be confirmed', () => {
  async function uploadWith(stored: () => Promise<boolean>) {
    const deleted: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'DELETE') deleted.push(String(url));
      return new Response('{}', { status: 200 });
    });
    const s = setup({ relayUrl: 'http://relay.test', fetch: fetchImpl as typeof fetch });
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    Object.assign(s.sdk.files, { send: async () => ({ transferId: 't9' }) });
    // the reply to the insert never arrived
    s.sdk.storage.addFile.mockRejectedValue(new Error('network'));
    s.sdk.storage.isFileStored.mockImplementation(stored);
    await expect(s.client.storage.upload(new File(['x'], 'a.txt', { type: 'text/plain' }), null)).rejects.toThrow('network');
    expect(s.sdk.storage.isFileStored).toHaveBeenCalledWith('t9');
    return deleted;
  }

  it('keeps the relay copy when the entry was saved', async () => {
    expect(await uploadWith(async () => true)).toEqual([]);
  });

  it('removes the relay copy when no entry holds it', async () => {
    expect(await uploadWith(async () => false)).toEqual(['http://relay.test/files/t9']);
  });

  it('keeps the relay copy when the server cannot be asked', async () => {
    expect(await uploadWith(() => Promise.reject(new Error('offline')))).toEqual([]);
  });
});

describe('live client, filing an attachment that already has a row', () => {
  const moved = { id: 'f1', transfer_id: 't2', origin_transfer_id: 't1', folder_id: null };
  const file = { id: 't1', name: 'a.pdf', size: 1, mime: null };

  async function withRows(rows: () => unknown[]) {
    const s = setup();
    s.sdk.storage.listFiles.mockImplementation((async () => rows()) as never);
    const moveFile = vi.fn(async (_id: string, folder: string | null) => ({ ...moved, folder_id: folder }));
    Object.assign(s.sdk.storage, { moveFile });
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    return { ...s, moveFile };
  }
  const violation = () => new TarryError('unknown', 'duplicate key value violates unique constraint', { code: '23505' });

  it('takes a re-sent file out of its note without filing it again', async () => {
    const s = await withRows(() => [moved]);
    await s.client.chat.hideAttachment('m1', file);
    expect(s.sdk.storage.addFile).not.toHaveBeenCalled();
    expect(s.sdk.chat.removeAttachment).toHaveBeenCalledWith('m1', 't1');
  });

  it('counts a row another device filed in between as filed', async () => {
    const s = await withRows(() => []);
    s.sdk.storage.addFile.mockRejectedValueOnce(violation());
    await s.client.chat.hideAttachment('m1', file);
    expect(s.sdk.chat.removeAttachment).toHaveBeenCalledWith('m1', 't1');
  });

  it('keeps the attachment when filing fails for another reason', async () => {
    const s = await withRows(() => []);
    s.sdk.storage.addFile.mockRejectedValueOnce(new Error('offline'));
    await expect(s.client.chat.hideAttachment('m1', file)).rejects.toThrow('offline');
    expect(s.sdk.chat.removeAttachment).not.toHaveBeenCalled();
  });

  it('moves the row of a re-sent file instead of adding a second one', async () => {
    const s = await withRows(() => [moved]);
    const row = await s.client.storage.addExisting({ transferId: 't1', name: 'a.pdf', mime: null, size: 1 }, 'docs');
    expect(s.sdk.storage.addFile).not.toHaveBeenCalled();
    expect(s.moveFile).toHaveBeenCalledWith('f1', 'docs');
    expect(row.folder_id).toBe('docs');
  });
});

describe('live client, files of the note-to-self chat', () => {
  type Row = { id: string; transfer_id: string; origin_transfer_id: string | null; folder_id: string | null; file_name: string; size: number; mime_type: string | null };
  const folderRow = (id: string, name: string) => ({ id, name, parent_id: null, created_at: '2027-01-01T00:00:00Z' });
  const row = (over: Partial<Row> = {}): Row => ({ id: 'f1', transfer_id: 't1', origin_transfer_id: 't1', folder_id: 'd1', file_name: 'a.pdf', size: 1, mime_type: null, ...over });
  const note = (id: string, ids: string[], at = '2027-01-01T00:00:00Z') => ({ id, role: 'user', content: '', status: 'complete', surface_ids: [], attachment_transfer_ids: ids, created_at: at });
  const ref = { id: 't1', name: 'a.pdf', size: 1, mime: null };

  /** A live client over an in-memory account: folders, storage rows, and the notes conversation `n1` in pages. */
  async function account(init: { folders?: ReturnType<typeof folderRow>[]; files?: Row[]; pages?: ReturnType<typeof note>[][]; held?: Record<string, number>; notesFailOnce?: boolean; fetch?: typeof fetch; unreadable?: string } = {}) {
    const folders = [...(init.folders ?? [])];
    let files = [...(init.files ?? [])];
    const pages = init.pages ?? [[]];
    const s = setup(init.fetch ? { relayUrl: 'http://relay.test', fetch: init.fetch } : {});
    for (const [id, size] of Object.entries(init.held ?? {})) await s.native.saveAttachment(id, `${id}.png`, new Uint8Array(size));
    // in place before the catch-up can start
    const read = s.native.readAttachment;
    s.native.readAttachment = async (id) => {
      if (id === init.unreadable) throw new Error('unreadable');
      return read(id);
    };
    const storage = {
      listFolders: vi.fn(async () => [...folders]),
      createFolder: vi.fn(async (name: string) => (folders.push(folderRow('d1', name)), folders.at(-1)!)),
      listFiles: vi.fn(async () => [...files]),
      addFile: vi.fn(async (input: { transferId: string; fileName: string; folderId: string; size: number; mimeType: string | null }) => {
        const added = row({ id: `row-${input.transferId}`, transfer_id: input.transferId, origin_transfer_id: input.transferId, folder_id: input.folderId, file_name: input.fileName, size: input.size, mime_type: input.mimeType });
        files.push(added);
        return added;
      }),
      deleteFile: vi.fn(async (id: string) => void (files = files.filter((f) => f.id !== id))),
      isFileStored: vi.fn(async (id: string) => files.some((f) => f.transfer_id === id)),
    };
    Object.assign(s.sdk.storage, storage);
    const chat = {
      listConversations: async () => [{ id: 'n1', kind: 'notes' }, { id: 'c1', kind: 'chat' }],
      // newest page first; `nextCursor` is the index of the next older one
      listMessages: vi.fn(async (_id: string, o: { before?: string | null } = {}) => {
        const i = o.before ? Number(o.before) : 0;
        return { messages: pages[i] ?? [], nextCursor: i + 1 < pages.length ? String(i + 1) : null };
      }),
      listSurfaces: async () => [],
      sendNote: vi.fn(async () => ({ job: null })),
      removeAttachment: s.sdk.chat.removeAttachment,
      deleteMessage: s.sdk.chat.deleteMessage,
      deleteMessagesBetween: vi.fn(async () => 2),
    };
    if (init.notesFailOnce) chat.listMessages.mockRejectedValueOnce(new Error('offline'));
    Object.assign(s.sdk.chat, chat);
    let sent = 0;
    Object.assign(s.sdk.files, { send: async () => ({ transferId: `up${++sent}` }) });
    const listeners: { onSubscribed?: () => void }[] = [];
    Object.assign(s.sdk.realtime, { addListener: (l: (typeof listeners)[number]) => (listeners.push(l), () => undefined) });
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    s.client.chat.conversations.subscribe(() => undefined);
    await vi.waitFor(() => expect(s.client.chat.conversations.getSnapshot()).toHaveLength(2));
    const reconnect = () => listeners.forEach((l) => l.onSubscribed?.());
    return { ...s, storage, noteChat: chat, reconnect, rows: () => files, folders };
  }

  it('files the attachments of a sent note in the personal folder, marked to keep', async () => {
    const s = await account();
    const keep = vi.spyOn(s.native, 'keepAttachment');
    await s.client.chat.send('n1', { text: '', engine: null, attachments: [new File(['abc'], 'b.txt', { type: 'text/plain' })], uploaded: [ref] });
    await vi.waitFor(() => expect(s.rows()).toHaveLength(2));
    expect(s.storage.createFolder).toHaveBeenCalledWith('개인 메모', null);
    expect(s.rows().map((f) => [f.transfer_id, f.file_name, f.folder_id])).toEqual([['t1', 'a.pdf', 'd1'], ['up1', 'b.txt', 'd1']]);
    await vi.waitFor(() => expect(keep).toHaveBeenCalledWith('up1'));
    expect(s.map.get('tarry.pc.personalFolder.u1')).toBe('d1');
  });

  it('sends the note even when it cannot be filed', async () => {
    const s = await account();
    s.storage.addFile.mockRejectedValue(new Error('offline'));
    await expect(s.client.chat.send('n1', { text: 'hi', engine: null, uploaded: [ref] })).resolves.toBeUndefined();
    expect(s.noteChat.sendNote).toHaveBeenCalled();
    await vi.waitFor(() => expect(s.storage.addFile).toHaveBeenCalled());
  });

  it('files nothing when the account changed while the note was being sent', async () => {
    const s = await account();
    s.noteChat.sendNote.mockImplementationOnce(async () => {
      await s.signOut();
      return { job: null };
    });
    await s.client.chat.send('n1', { text: 'hi', engine: null, uploaded: [ref] });
    await new Promise((r) => setTimeout(r, 20));
    expect(s.storage.addFile).not.toHaveBeenCalled();
  });

  it('catches up with every page of the notes, filing only what this PC holds, with its real name and size', async () => {
    const s = await account({ pages: [[note('m2', ['gone'])], [note('m1', ['held'])]], held: { held: 5 } });
    await vi.waitFor(() => expect(s.rows()).toHaveLength(1));
    expect(s.storage.addFile).toHaveBeenCalledWith({ transferId: 'held', fileName: 'held.png', mimeType: 'image/png', size: 5, folderId: 'd1' });
    expect(s.noteChat.listMessages.mock.calls.every(([id]) => id === 'n1')).toBe(true);
  });

  it('catches up on a later connection when the notes could not be read', async () => {
    const s = await account({ pages: [[note('m1', ['held'])]], held: { held: 1 }, notesFailOnce: true });
    await vi.waitFor(() => expect(s.noteChat.listMessages).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(s.rows()).toEqual([]);
    s.reconnect();
    await vi.waitFor(() => expect(s.rows()).toHaveLength(1));
  });

  it('loads no note pages again once it has caught up', async () => {
    for (const init of [{ pages: [[note('m1', ['held'])]], held: { held: 1 } }, { pages: [[note('m1', [])]] }]) {
      const s = await account(init);
      await vi.waitFor(() => expect(s.noteChat.listMessages).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 20));
      const loads = s.noteChat.listMessages.mock.calls.length;
      s.reconnect();
      await new Promise((r) => setTimeout(r, 20));
      expect(s.noteChat.listMessages).toHaveBeenCalledTimes(loads);
      handle?.dispose();
    }
  });

  it('files the others when one copy cannot be read', async () => {
    const s = await account({ pages: [[note('m1', ['bad', 'good'])]], held: { bad: 1, good: 1 }, unreadable: 'bad' });
    await vi.waitFor(() => expect(s.rows().map((f) => f.transfer_id)).toEqual(['good']));
  });

  it('catches up again after the account changed', async () => {
    const s = await account({ pages: [[note('m1', ['held'])]], held: { held: 1 } });
    await vi.waitFor(() => expect(s.rows()).toHaveLength(1));
    s.rows().length = 0;
    // the same account is still caught up
    s.reconnect();
    await new Promise((r) => setTimeout(r, 20));
    expect(s.rows()).toEqual([]);
    await s.client.auth.signOut();
    s.signInAgain();
    await vi.waitFor(() => expect(s.rows()).toHaveLength(1));
  });

  it.each([
    ['attachment', (s: Awaited<ReturnType<typeof account>>) => s.client.chat.deleteAttachment('m1', ref)],
    ['message', (s: Awaited<ReturnType<typeof account>>) => s.client.chat.deleteMessage('m1')],
  ])('deleting a note %s deletes its row in the personal folder, after the note', async (_what, remove) => {
    const s = await account({ folders: [folderRow('d1', '개인 메모')], files: [row()] });
    s.qc.setQueryData(['tarry', 'chat', 'pc', 'n1'], { messages: [note('m1', ['t1'])], surfaces: [], transfers: new Map() });
    await remove(s);
    expect(s.storage.deleteFile).toHaveBeenCalledWith('f1');
    const noteGone = [...s.sdk.chat.removeAttachment.mock.invocationCallOrder, ...s.sdk.chat.deleteMessage.mock.invocationCallOrder];
    expect(noteGone[0]!).toBeLessThan(s.storage.deleteFile.mock.invocationCallOrder[0]!);
  });

  it('leaves the row of a file the user moved to another folder, and rows when another chat loses a message', async () => {
    const moved = await account({ folders: [folderRow('d1', '개인 메모')], files: [row({ folder_id: 'other' })] });
    await moved.client.chat.deleteAttachment('m1', ref);
    expect(moved.storage.deleteFile).not.toHaveBeenCalled();
    const other = await account({ folders: [folderRow('d1', '개인 메모')], files: [row()] });
    other.qc.setQueryData(['tarry', 'chat', 'pc', 'c1'], { messages: [note('m1', ['t1'])], surfaces: [], transfers: new Map() });
    await other.client.chat.deleteMessage('m1');
    expect(other.storage.deleteFile).not.toHaveBeenCalled();
  });

  it('deleting a storage file takes it off its note, on whatever page', async () => {
    const s = await account({ files: [row({ transfer_id: 't9' })], pages: [[note('m2', ['x'])], [note('m1', ['t1'])]] });
    await s.client.storage.deleteFile('f1');
    expect(s.storage.deleteFile).toHaveBeenCalledWith('f1');
    expect(s.sdk.chat.removeAttachment.mock.calls).toEqual([['m1', 't1']]);
  });

  it('deletes nothing when the notes cannot be read', async () => {
    const s = await account({ files: [row()] });
    s.noteChat.listMessages.mockRejectedValue(new Error('offline'));
    await expect(s.client.storage.deleteFile('f1')).rejects.toThrow('offline');
    expect(s.storage.deleteFile).not.toHaveBeenCalled();
    expect(s.rows()).toHaveLength(1);
  });

  const relayDeletes = () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}', { status: 200 }));
    const deletes = () => fetchImpl.mock.calls.flatMap(([url, init], i) => (init?.method === 'DELETE' ? [{ url: String(url), order: fetchImpl.mock.invocationCallOrder[i]! }] : []));
    return { fetch: fetchImpl as typeof fetch, deletes };
  };

  it('takes the file off its note, then deletes the row, and leaves the blob to the client', async () => {
    const relay = relayDeletes();
    const s = await account({ files: [row()], pages: [[note('m1', ['t1'])]], fetch: relay.fetch });
    await s.client.storage.deleteFile('f1');
    expect(s.sdk.chat.removeAttachment.mock.invocationCallOrder[0]!).toBeLessThan(s.storage.deleteFile.mock.invocationCallOrder[0]!);
    // `sdk.storage.deleteFile` removes the blob, once nothing else uses it
    expect(relay.deletes()).toEqual([]);
  });

  it('leaves the blob of a chat attachment that was also in storage', async () => {
    const relay = relayDeletes();
    // filed from an agent chat, whose message the notes do not show
    const s = await account({ files: [row({ folder_id: 'other' })], fetch: relay.fetch });
    await s.client.storage.deleteFile('f1');
    expect(s.storage.deleteFile).toHaveBeenCalledWith('f1');
    expect(relay.deletes()).toEqual([]);
  });

  it('deletes nothing when the file cannot be taken off its note, and does on a retry', async () => {
    const s = await account({ files: [row()], pages: [[note('m1', ['t1'])]] });
    s.sdk.chat.removeAttachment.mockRejectedValueOnce(new Error('offline'));
    await expect(s.client.storage.deleteFile('f1')).rejects.toThrow();
    expect(s.storage.deleteFile).not.toHaveBeenCalled();
    await s.client.storage.deleteFile('f1');
    expect(s.storage.deleteFile).toHaveBeenCalledWith('f1');
  });

  it('deletes a file that is in no note as before, and keeps a blob another row points at', async () => {
    const relay = relayDeletes();
    const s = await account({ files: [row(), row({ id: 'f2', origin_transfer_id: null })], pages: [[note('m1', ['x'])]], fetch: relay.fetch });
    await s.client.storage.deleteFile('f1');
    expect(s.storage.deleteFile).toHaveBeenCalledWith('f1');
    expect(s.sdk.chat.removeAttachment).not.toHaveBeenCalled();
    expect(relay.deletes()).toEqual([]);
  });

  const old = () => ({
    folders: [folderRow('d1', '개인 메모')],
    files: [row(), row({ id: 'f2', transfer_id: 't2', origin_transfer_id: 't2', folder_id: 'other' }), row({ id: 'f3', transfer_id: 't3', origin_transfer_id: 't3' })],
    pages: [[note('m3', ['t3'], '2027-02-01T00:00:00Z')], [note('m1', ['t1', 't2'], '2026-12-01T00:00:00Z')]],
  });

  it('a period delete removes the messages only: storage keeps the files of old notes', async () => {
    const s = await account(old());
    expect(await s.client.chat.deleteBefore(new Date('2027-01-01T00:00:00Z'))).toBe(2);
    expect(s.storage.deleteFile).not.toHaveBeenCalled();
    expect(s.rows().map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
  });

  it('tells the screen which folder is the personal one, creating it only when asked', async () => {
    const s = await account();
    const off = s.client.storage.subscribe(() => undefined);
    await vi.waitFor(() => expect(s.client.storage.getSnapshot().loading).toBe(false));
    expect(s.client.storage.getSnapshot().personalFolderId).toBeNull();
    await expect(s.client.storage.ensurePersonalFolder()).resolves.toMatchObject({ id: 'd1', name: '개인 메모' });
    await vi.waitFor(() => expect(s.client.storage.getSnapshot().personalFolderId).toBe('d1'));
    off();
  });

  it('finds a folder named in the other language, and answers null when it cannot', async () => {
    const s = await account({ folders: [folderRow('en', 'Personal notes')] });
    await expect(s.client.storage.ensurePersonalFolder()).resolves.toMatchObject({ id: 'en' });
    s.storage.listFolders.mockRejectedValue(new Error('offline'));
    await expect(s.client.storage.ensurePersonalFolder()).resolves.toBeNull();
    expect(s.storage.createFolder).not.toHaveBeenCalled();
  });
});

describe('the puppy on the live client', () => {
  it('with petSync off the live client never calls the server for the pet', async () => {
    const s = setup();
    s.client.pet.subscribe(() => undefined);
    await vi.waitFor(() => expect(s.client.pet.getSnapshot().record).not.toBeNull());
    await s.client.pet.care('feed');
    expect(s.client.pet.getSnapshot()).toMatchObject({ online: true, record: { fedOn: expect.any(String) } });
    expect(s.map.has('tarry.pet.record.u1')).toBe(true);
    expect(s.client.flags.petSync).toBe(false);
    expect(s.sdk.pet.get).not.toHaveBeenCalled();
    expect(s.sdk.pet.care).not.toHaveBeenCalled();
    expect(s.sdk.pet.share).not.toHaveBeenCalled();
    expect(s.rpc).not.toHaveBeenCalledWith('pet_care', expect.anything());
    expect(s.from).not.toHaveBeenCalledWith('pets');
  });

  it('a record that cannot be read is told apart from one still loading', async () => {
    const s = setup();
    const read = s.map.get.bind(s.map);
    vi.spyOn(s.map, 'get').mockImplementation((key) => {
      if (key === 'tarry.pet.record.u1') throw new Error('the disk says no');
      return read(key);
    });
    s.client.pet.subscribe(() => undefined);
    await vi.waitFor(() => expect(s.client.pet.getSnapshot()).toEqual({ record: null, online: false }), { timeout: 10_000 });
  }, 15_000);

  it('shows nothing of the puppy after sign-out', async () => {
    const s = setup();
    s.client.pet.subscribe(() => undefined);
    await vi.waitFor(() => expect(s.client.pet.getSnapshot().record).not.toBeNull());
    await s.client.auth.signOut();
    expect(s.client.pet.getSnapshot().record).toBeNull();
    await s.client.pet.care('play');
    expect(JSON.parse(s.map.get('tarry.pet.record.u1')!).record.playedOn).toBeNull();
  });

  it('a switch to another account without a sign-out shows that account\u2019s puppy', async () => {
    const s = setup();
    s.client.pet.subscribe(() => undefined);
    await vi.waitFor(() => expect(s.client.pet.getSnapshot().record).not.toBeNull());
    await s.client.pet.care('play');
    s.switchTo('u2');
    await vi.waitFor(() => expect(s.client.pet.getSnapshot().record).not.toBeNull());
    expect(s.client.pet.getSnapshot().record?.playedOn).toBeNull();
    expect(s.map.has('tarry.pet.record.u2')).toBe(true);
  });

  it('with petSync on an invalidation reads the server again', async () => {
    const s = setup({ flags: { petSync: true, gems: false, paidGems: false } });
    s.client.pet.subscribe(() => undefined);
    await vi.waitFor(() => expect(s.sdk.pet.get).toHaveBeenCalledTimes(1));
    await s.qc.invalidateQueries({ queryKey: qk.pet });
    await vi.waitFor(() => expect(s.sdk.pet.get).toHaveBeenCalledTimes(2));
  });

  it('deleting the account removes the record of this PC', async () => {
    const s = setup();
    s.client.pet.subscribe(() => undefined);
    await vi.waitFor(() => expect(s.map.has('tarry.pet.record.u1')).toBe(true));
    await s.client.auth.deleteAccount();
    expect(s.map.has('tarry.pet.record.u1')).toBe(false);
  });
});

/** The wiring of registration, the AI switch and the tray, on the real live client over a fake SDK. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TarryError } from '@tarry/client';
import type { Device } from '@tarry/shared';
import { createBrowserNative, type RuntimeEvent } from '../../native/bridge';
import { createLiveClient, type LiveHandle } from './liveClient';

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ channel: () => ({ on: () => ({ subscribe: () => undefined }) }), removeAllChannels: async () => undefined }),
}));

const row = (over: Partial<Device> = {}) => ({ id: 'pc1', type: 'pc', is_core: false, revoked_at: null, ...over }) as Device;

let handle: LiveHandle | null = null;
afterEach(() => handle?.dispose());

function setup(opts: { relayUrl?: string; fetch?: typeof fetch } = {}) {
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
  const sdk = {
    supabase: { auth: { getSession: async () => ({ data: { session } }), signOut }, from: () => query, functions: { invoke: async () => ({ data: { token: 't' }, error: null }) } },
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
  const signInAgain = () => {
    session = { user: { id: 'u1', email: 'a@b.co' }, access_token: 'a', refresh_token: 'r' };
    listeners.forEach((l) => l('SIGNED_IN', session));
  };
  return { client, sdk, map, native, signInAgain, emit: (e: RuntimeEvent) => runtimeEvent(e), runtime: handle.runtime, signOut, setTrayCoreVisible, setDevices: (d: Device[]) => (devices = d), qc: handle.queryClient };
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

describe('live client, files the server does not have', () => {
  /** A relay that answers only "which of these are missing" with whatever `gone` holds. */
  async function withLostFile() {
    const gone = new Set(['lost']);
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (!String(url).endsWith('/files/exists')) return new Response('{}', { status: 200 });
      const { ids } = JSON.parse(String(init?.body)) as { ids: string[] };
      return new Response(JSON.stringify({ missing: ids.filter((id) => gone.has(id)) }), { status: 200 });
    });
    const s = setup({ relayUrl: 'http://relay.test', fetch: fetchImpl as typeof fetch });
    s.sdk.storage.listFiles.mockResolvedValue([{ transfer_id: 'lost', size: 1, file_name: 'a.bin' }] as never);
    Object.assign(s.sdk.storage, { listFolders: async () => [] });
    await vi.waitFor(() => expect(s.client.devices.getSnapshot().registration).toBe('ready'));
    await vi.waitFor(() => expect(s.client.storage.getSnapshot().notFound).toEqual(['lost']));
    return { ...s, gone };
  }

  it('drops the mark when the drawer is opened after another device uploaded the file again', async () => {
    const s = await withLostFile();
    s.gone.clear();
    const off = s.client.storage.subscribe(() => undefined);
    await vi.waitFor(() => expect(s.client.storage.getSnapshot().notFound).toEqual([]));
    off();
  });

  it('drops the mark when the drawer list is read again', async () => {
    const s = await withLostFile();
    const off = s.client.storage.subscribe(() => undefined);
    await new Promise((r) => setTimeout(r, 20));
    expect(s.client.storage.getSnapshot().notFound).toEqual(['lost']);
    s.gone.clear();
    await s.qc.invalidateQueries();
    await vi.waitFor(() => expect(s.client.storage.getSnapshot().notFound).toEqual([]));
    off();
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

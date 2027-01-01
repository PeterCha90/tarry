/** The registration, AI, storage and bookmark wiring of the real ports, on a stubbed client. */
import { QueryClient } from '@tanstack/react-query';
import type { TarryClient } from '@tarry/client';
import { createClientPorts } from './clientPorts';

jest.mock('@/native/fileTransfer', () => ({
  ...jest.requireActual('@/native/fileTransfer'),
  listReceivedFiles: jest.fn(() => [{ name: 'a.png', uri: 'file:///doc/Tarry/aaaaaaaa-a.png', size: 3 }]),
  readLocalFile: jest.fn(async () => new Uint8Array([1, 2, 3])),
}));

const store = (globalThis as unknown as { __secureStore: Map<string, string> }).__secureStore;
const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const device = (id: string, over: object = {}) => ({ id, user_id: 'u1', is_core: false, revoked_at: null, ...over });
const file = (transfer_id: string) => ({ id: transfer_id, transfer_id, size: 3, file_name: 'a.png', mime_type: 'image/png' });

const clients: QueryClient[] = [];
const offs: (() => void)[] = [];
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  clients.splice(0).forEach((c) => c.clear());
  store.clear();
});

function setup(options: { devices?: () => Promise<unknown[]> } = {}) {
  const world = { devices: [device('d1'), device('core', { is_core: true })] };
  const namespace = (own: object = {}) => new Proxy(own, { get: (t, k) => (k in t ? (t as never)[k] : () => Promise.resolve([])) });
  let authChange: (e: string, s: unknown) => void = () => undefined;
  const spies = {
    ensureRegistered: jest.fn(async () => ({ device: device('d1'), created: false })),
    getThisDevice: jest.fn(async () => device('d1') as ReturnType<typeof device> | null),
    signOutDevice: jest.fn(async () => device('d1')),
    localSignOut: jest.fn(async () => ({ error: null })),
    missing: jest.fn(async (ids: readonly string[]) => [...ids]),
    restore: jest.fn(async (id: string) => ({ id })),
    usage: jest.fn(async () => ({ usedBytes: 5, quotaBytes: 10 })),
    create: jest.fn(async () => ({ id: 'b1', url: 'https://a.co', title: null })),
    fillPreview: jest.fn(() => new Promise<unknown>(() => undefined)),
    listBookmarks: jest.fn(async () => []),
  };
  const client = {
    ctx: { newId: () => 'id1', userId: async () => 'u1', relay: { missing: spies.missing, restore: spies.restore } },
    auth: {
      getSession: () => Promise.resolve({ user: { id: 'u1', email: 'a@b.co' } }),
      onAuthStateChange: (cb: typeof authChange) => {
        authChange = cb;
        return () => undefined;
      },
    },
    devices: namespace({
      list: options.devices ?? (async () => world.devices),
      ensureRegistered: spies.ensureRegistered,
      getThisDevice: spies.getThisDevice,
      signOutDevice: spies.signOutDevice,
    }),
    storage: namespace({ listFiles: async () => [file('aaaaaaaa-1'), file('bbbbbbbb-2')], usage: spies.usage }),
    bookmarks: namespace({ create: spies.create, fillPreview: spies.fillPreview, list: spies.listBookmarks }),
    live: { getSnapshot: () => ({ shared: {}, runs: {}, order: [] }), subscribe: () => () => undefined },
    keyStore: { getDeviceKey: () => Promise.resolve(null) },
    realtime: { addListener: () => () => undefined },
    supabase: { auth: { signOut: spies.localSignOut } },
    files: namespace(),
    chat: namespace(),
    todos: namespace(),
    notepad: namespace(),
    jobs: namespace(),
    calendar: namespace(),
    reminders: namespace(),
    profile: namespace(),
    subscription: namespace(),
  } as unknown as TarryClient;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  const ports = createClientPorts({ client, queryClient: qc, initialDeviceId: null });
  const watch = (...stores: { subscribe(l: () => void): () => void }[]) => stores.forEach((s) => offs.push(s.subscribe(() => undefined)));
  watch(ports.devices.state, ports.core.state, ports.storage.state, ports.bookmarks.state);
  return { ports, spies, world, qc, watch, authChange: (s: unknown) => authChange('', s) };
}

describe('registration through the ports', () => {
  it('records this phone, then copies missing files up once', async () => {
    const s = setup();
    await flush();
    expect(s.ports.devices.state.getSnapshot().registration).toBe('pending');
    await s.ports.devices.ensureRegistered();
    await flush();
    expect(s.ports.devices.state.getSnapshot()).toMatchObject({ registration: 'ready', thisDeviceId: 'd1' });
    expect(s.spies.restore).toHaveBeenCalledTimes(1);
    expect(s.spies.restore).toHaveBeenCalledWith('aaaaaaaa-1', expect.objectContaining({ retain: true }));
    expect(s.ports.storage.state.getSnapshot().notFound).toEqual(['bbbbbbbb-2']);
    expect(await s.ports.storage.usage()).toEqual({ ok: true, value: { usedBytes: 5, quotaBytes: 10 } });
  });

  it('knows whether AI is on, and remembers it', async () => {
    const s = setup();
    await flush();
    expect(s.ports.core.state.getSnapshot().aiEnabled).toBe(true);
    expect(store.get('tarry.aiEnabled.u1')).toBeDefined();
  });

  it('answers from memory while the device list cannot be read', async () => {
    store.set('tarry.aiEnabled.u1', '1');
    const s = setup({ devices: () => Promise.reject(new Error('offline')) });
    await flush();
    expect(s.ports.core.state.getSnapshot().aiEnabled).toBe(true);
  });

  it('answers null with neither a list nor a memory', async () => {
    const s = setup({ devices: () => Promise.reject(new Error('offline')) });
    await flush();
    expect(s.ports.core.state.getSnapshot().aiEnabled).toBeNull();
  });

  it('signs out locally once another device has signed this one out', async () => {
    const s = setup();
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    s.spies.getThisDevice.mockResolvedValue(device('d1', { revoked_at: 'now' }) as never);
    s.world.devices = [device('core', { is_core: true })];
    await s.qc.invalidateQueries();
    await flush();
    expect(s.spies.localSignOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(s.ports.auth.state.getSnapshot().status).toBe('signedOut');
    expect(s.ports.devices.state.getSnapshot().thisDeviceId).toBeNull();
  });

  it('signing this phone out ends the local session too', async () => {
    const s = setup();
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    expect((await s.ports.devices.signOutDevice('core')).ok).toBe(true);
    expect(s.spies.localSignOut).not.toHaveBeenCalled();
    expect((await s.ports.devices.signOutDevice('d1')).ok).toBe(true);
    expect(s.spies.signOutDevice).toHaveBeenLastCalledWith('d1');
    expect(s.spies.localSignOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});

describe('a failed sign-out of this phone', () => {
  it('keeps the phone registered', async () => {
    const s = setup();
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    s.spies.signOutDevice.mockRejectedValueOnce(new Error('offline'));
    expect((await s.ports.devices.signOutDevice('d1')).ok).toBe(false);
    await flush();
    expect(s.ports.devices.state.getSnapshot().registration).toBe('ready');
    expect(s.spies.localSignOut).not.toHaveBeenCalled();
  });
});

describe('bookmarks', () => {
  it('hands the saved row back before the preview has arrived', async () => {
    const s = setup();
    await flush();
    const res = await s.ports.bookmarks.add('https://a.co');
    expect(res).toMatchObject({ ok: true, value: { id: 'b1' } });
    expect(s.spies.fillPreview).toHaveBeenCalledWith(expect.objectContaining({ id: 'b1' }));
  });

  it('reads the list again once the preview is written', async () => {
    const s = setup();
    await flush();
    s.spies.fillPreview.mockResolvedValue({ id: 'b1' });
    s.spies.listBookmarks.mockClear();
    await s.ports.bookmarks.add('https://a.co');
    await flush();
    expect(s.spies.listBookmarks.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

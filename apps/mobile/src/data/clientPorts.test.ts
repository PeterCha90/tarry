/** The registration, AI, storage and bookmark wiring of the real ports, on a stubbed client. */
import { QueryClient } from '@tanstack/react-query';
import { TarryError, createChatApi, createFilesApi, createStorageApi, type TarryClient } from '@tarry/client';
import { qk } from '@tarry/client/react';
import { SHIPPED_FLAGS } from '@tarry/shared';
import { createClientPorts } from './clientPorts';
import { registerForPush } from '@/native/push';
import { readLocalFile, writeReceivedFile } from '@/native/fileTransfer';

const push = jest.requireMock('expo-notifications') as { getDevicePushTokenAsync: jest.Mock; unregisterForNotificationsAsync: jest.Mock };

/** The phone's received files, in memory. */
const mockReceived: { name: string; uri: string; size: number }[] = [];
const received = (id: string, size: number, name = 'a.png') => ({ name, uri: `file:///doc/Tarry/${id.slice(0, 8)}-${name}`, size });
jest.mock('@/native/fileTransfer', () => ({
  ...jest.requireActual('@/native/fileTransfer'),
  listReceivedFiles: jest.fn(() => [...mockReceived]),
  readLocalFile: jest.fn(async () => new Uint8Array([1, 2, 3])),
  writeReceivedFile: jest.fn(async (id: string, name: string, bytes: Uint8Array) => {
    mockReceived.push({ name, uri: `file:///doc/Tarry/${id.slice(0, 8)}-${name}`, size: bytes.length });
  }),
}));

const store = (globalThis as unknown as { __secureStore: Map<string, string> }).__secureStore;
const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const device = (id: string, over: object = {}) => ({ id, user_id: 'u1', is_core: false, revoked_at: null, ...over });
const file = (transfer_id: string, over: object = {}) => ({
  id: transfer_id,
  transfer_id,
  origin_transfer_id: null as string | null,
  size: 3,
  file_name: 'a.png',
  mime_type: 'image/png',
  restore_requested_at: null as string | null,
  restored_at: null as string | null,
  ...over,
});

beforeEach(() => {
  mockReceived.splice(0, mockReceived.length, received('aaaaaaaa-1', 3));
});

const clients: QueryClient[] = [];
const offs: (() => void)[] = [];
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  push.getDevicePushTokenAsync.mockClear();
  push.unregisterForNotificationsAsync.mockClear();
  clients.splice(0).forEach((c) => c.clear());
  store.clear();
});

function setup(options: { devices?: () => Promise<unknown[]>; deleteRelayFile?: (id: string) => Promise<void> } = {}) {
  const world = { devices: [device('d1'), device('core', { is_core: true })] };
  const namespace = (own: object = {}) => new Proxy(own, { get: (t, k) => (k in t ? (t as never)[k] : () => Promise.resolve([])) });
  let authChange: (e: string, s: unknown) => void = () => undefined;
  const spies = {
    ensureRegistered: jest.fn(async () => ({ device: device('d1'), created: false })),
    getThisDevice: jest.fn(async () => device('d1') as ReturnType<typeof device> | null),
    signOutDevice: jest.fn(async () => device('d1')),
    localSignOut: jest.fn(async () => ({ error: null })),
    create: jest.fn(async () => ({ id: 'b1', url: 'https://a.co', title: null })),
    fillPreview: jest.fn(() => new Promise<unknown>(() => undefined)),
    listBookmarks: jest.fn(async () => []),
    listFiles: jest.fn(async () => [file('aaaaaaaa-1'), file('bbbbbbbb-2')]),
    // an entry past the server's row cap: the drawer holds it although `listFiles` does not show it
    isFileStored: jest.fn(async (id: string) => ['aaaaaaaa-1', 'bbbbbbbb-2', 'eeeeeeee-5'].includes(id)),
    addFile: jest.fn(async () => file('cccccccc-3')),
    upload: jest.fn(async (_input: object) => ({ id: 'cccccccc-3' })),
    remove: jest.fn(async () => undefined),
    listTransfers: jest.fn(async () => [] as object[]),
    completeRestore: jest.fn(async (id: string, transferId: string) => file(transferId, { id })),
    requestRestore: jest.fn(async (id: string) => file(id)),
    requestRestores: jest.fn(async (_ids: readonly string[]) => undefined),
    pictureFileIds: jest.fn(async () => [] as string[]),
    removeAttachment: jest.fn(async () => undefined),
    update: jest.fn(async (_id: string, _patch: object) => device('d1')),
    signOut: jest.fn(async () => undefined),
    sessionUser: jest.fn(async () => 'u1'),
  };
  const ctx = { newId: () => 'id1', userId: spies.sessionUser, relay: { upload: spies.upload, remove: spies.remove }, keyStore: { getDeviceKey: () => Promise.resolve(null) } };
  const client = {
    ctx,
    auth: {
      signOut: spies.signOut,
      signInWithPassword: async () => undefined,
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
      update: spies.update,
    }),
    storage: namespace({ listFiles: spies.listFiles, isFileStored: spies.isFileStored, addFile: spies.addFile, completeRestore: spies.completeRestore, requestRestore: spies.requestRestore, requestRestores: spies.requestRestores }),
    bookmarks: namespace({ create: spies.create, fillPreview: spies.fillPreview, list: spies.listBookmarks }),
    live: { getSnapshot: () => ({ shared: {}, runs: {}, order: [] }), subscribe: () => () => undefined },
    flags: SHIPPED_FLAGS,
    keyStore: ctx.keyStore,
    realtime: { addListener: () => () => undefined },
    supabase: { auth: { signOut: spies.localSignOut }, functions: { invoke: async () => ({ error: null }) } },
    files: { ...createFilesApi(ctx as never), listTransfers: spies.listTransfers },
    chat: namespace({ removeAttachment: spies.removeAttachment }),
    todos: namespace(),
    notepad: namespace({ pictureFileIds: spies.pictureFileIds }),
    jobs: namespace(),
    calendar: namespace(),
    reminders: namespace(),
    profile: namespace(),
    subscription: namespace(),
  } as unknown as TarryClient;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  const ports = createClientPorts({ client, queryClient: qc, initialDeviceId: null, ...(options.deleteRelayFile ? { deleteRelayFile: options.deleteRelayFile } : {}) });
  const watch = (...stores: { subscribe(l: () => void): () => void }[]) => stores.forEach((s) => offs.push(s.subscribe(() => undefined)));
  watch(ports.devices.state, ports.core.state, ports.storage.state, ports.bookmarks.state);
  return { ports, spies, world, qc, watch, authChange: (s: unknown) => authChange('', s) };
}

describe('registration through the ports', () => {
  it('records this phone', async () => {
    const s = setup();
    await flush();
    expect(s.ports.devices.state.getSnapshot().registration).toBe('pending');
    await s.ports.devices.ensureRegistered();
    await flush();
    expect(s.ports.devices.state.getSnapshot()).toMatchObject({ registration: 'ready', thisDeviceId: 'd1' });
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

describe('signing out in settings', () => {
  const registered = async () => {
    const s = setup();
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    return s;
  };

  it('stops reminders for this phone before the session ends', async () => {
    const s = await registered();
    await s.ports.auth.signOut();
    expect(s.spies.update).toHaveBeenCalledWith('d1', { push_token: null });
    expect(s.spies.update.mock.invocationCallOrder[0]!).toBeLessThan(s.spies.signOut.mock.invocationCallOrder[0]!);
    expect(s.ports.auth.state.getSnapshot().status).toBe('signedOut');
  });

  it('still signs out when the token cannot be cleared', async () => {
    const s = await registered();
    s.spies.update.mockRejectedValue(new Error('offline'));
    await s.ports.auth.signOut();
    expect(s.spies.signOut).toHaveBeenCalled();
    expect(s.ports.auth.state.getSnapshot().status).toBe('signedOut');
  });

  it('signs out after 3 seconds when clearing the token never settles', async () => {
    const s = await registered();
    s.spies.update.mockReturnValue(new Promise(() => undefined));
    jest.useFakeTimers();
    try {
      const done = s.ports.auth.signOut();
      await jest.advanceTimersByTimeAsync(2999);
      expect(s.spies.signOut).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      await done;
      expect(s.spies.signOut).toHaveBeenCalled();
      expect(s.ports.auth.state.getSnapshot().status).toBe('signedOut');
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('pushes to a signed-out phone', () => {
  const OWED = 'tarry.pushClearOwed';
  const registered = async () => {
    const s = setup();
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    return s;
  };

  it('stop on the phone itself when the server cannot be told, and start again at the next sign-in', async () => {
    const s = await registered();
    s.spies.update.mockRejectedValue(new Error('offline'));
    await s.ports.auth.signOut();
    await flush();
    expect(s.ports.auth.state.getSnapshot().status).toBe('signedOut');
    expect(push.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
    expect(JSON.parse(store.get(OWED)!)).toEqual([{ userId: 'u1', deviceId: 'd1' }]);

    s.authChange({ user: { id: 'u1', email: 'a@b.co' } });
    expect(await registerForPush()).toEqual({ status: 'granted', token: 'apns:abc123' });
    expect(push.getDevicePushTokenAsync).toHaveBeenCalledTimes(1);
    expect(push.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
  });

  it('are turned off even when another way ends the session', async () => {
    const s = await registered();
    s.authChange(null);
    await flush();
    expect(push.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
  });

  it('do not hold up the sign-out while the phone is still unregistering', async () => {
    const s = await registered();
    let finish = () => undefined as void;
    push.unregisterForNotificationsAsync.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    await s.ports.auth.signOut();
    expect(s.ports.auth.state.getSnapshot().status).toBe('signedOut');
    finish();
    await flush();
  });

  it('owes the server nothing once the token was cleared', async () => {
    const s = await registered();
    await s.ports.auth.signOut();
    expect(store.get(OWED)).toBeUndefined();
  });

  it('has the old token cleared when that account signs in again, and no other account touched', async () => {
    store.set(OWED, JSON.stringify([{ userId: 'u1', deviceId: 'old' }, { userId: 'u1', deviceId: 'd1' }, { userId: 'u2', deviceId: 'theirs' }]));
    const s = await registered();
    // d1 is this sign-in's own row: its token is about to be written afresh, so a late clear must not wipe it
    expect(s.spies.update.mock.calls).toEqual([['old', { push_token: null }]]);
    expect(JSON.parse(store.get(OWED)!)).toEqual([{ userId: 'u2', deviceId: 'theirs' }]);
  });

  // what PostgREST answers when the update matched no row this login may write: deleted, or signed out
  const rowGone = () => new TarryError('unknown', 'JSON object requested, multiple (or no) rows returned', { code: 'PGRST116' });

  it('drops an owed clear whose row no longer exists', async () => {
    store.set(OWED, JSON.stringify([{ userId: 'u1', deviceId: 'gone' }]));
    const s = setup();
    s.spies.update.mockRejectedValue(rowGone());
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    expect(s.spies.update).toHaveBeenCalledWith('gone', { push_token: null });
    expect(store.get(OWED)).toBeUndefined();
  });

  it('keeps it when the account changed on the way: the row was only out of reach', async () => {
    store.set(OWED, JSON.stringify([{ userId: 'u1', deviceId: 'old' }]));
    const s = setup();
    s.spies.update.mockImplementation(async () => {
      s.spies.sessionUser.mockResolvedValue('u2');
      throw rowGone();
    });
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    expect(JSON.parse(store.get(OWED)!)).toEqual([{ userId: 'u1', deviceId: 'old' }]);
  });

  it('keeps owing the clear while it goes on failing', async () => {
    store.set(OWED, JSON.stringify([{ userId: 'u1', deviceId: 'old' }]));
    const s = setup();
    s.spies.update.mockRejectedValue(new Error('offline'));
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    expect(s.ports.devices.state.getSnapshot().registration).toBe('ready');
    expect(JSON.parse(store.get(OWED)!)).toEqual([{ userId: 'u1', deviceId: 'old' }]);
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

describe('files are kept until deleted', () => {
  it('taking a file out of a note leaves the relay copy the drawer still uses', async () => {
    const deleteRelayFile = jest.fn(async () => undefined);
    const s = setup({ deleteRelayFile });
    expect(await s.ports.chat.deleteAttachment('m1', 'aaaaaaaa-1')).toMatchObject({ ok: true });
    expect(s.spies.removeAttachment).toHaveBeenCalledWith('m1', 'aaaaaaaa-1');
    expect(deleteRelayFile).not.toHaveBeenCalled();
    // a file nothing else holds still goes
    expect(await s.ports.chat.deleteAttachment('m1', 'dddddddd-4')).toMatchObject({ ok: true });
    expect(deleteRelayFile).toHaveBeenCalledWith('dddddddd-4');
  });

  it('deletes nothing when the drawer cannot be read', async () => {
    const deleteRelayFile = jest.fn(async () => undefined);
    const s = setup({ deleteRelayFile });
    s.spies.isFileStored.mockRejectedValue(new Error('offline'));
    expect((await s.ports.chat.deleteAttachment('m1', 'aaaaaaaa-1')).ok).toBe(false);
    expect(deleteRelayFile).not.toHaveBeenCalled();
    expect(s.spies.removeAttachment).not.toHaveBeenCalled();
  });

  it('keeps the server copy of a drawer file that the list is too long to show', async () => {
    const deleteRelayFile = jest.fn(async () => undefined);
    const s = setup({ deleteRelayFile });
    expect(await s.ports.chat.deleteAttachment('m1', 'eeeeeeee-5')).toMatchObject({ ok: true });
    expect(deleteRelayFile).not.toHaveBeenCalled();
    s.qc.setQueryData([...qk.chat, 'port', 'c1'], { messages: [{ id: 'm2', attachment_transfer_ids: ['eeeeeeee-5', 'dddddddd-4'] }] });
    expect(await s.ports.chat.deleteMessage('m2')).toMatchObject({ ok: true });
    // the other file of the same message is held by nothing
    expect(deleteRelayFile.mock.calls).toEqual([['dddddddd-4']]);
  });

  it('deletes no file of a message when the drawer cannot be asked about one of them', async () => {
    const deleteRelayFile = jest.fn(async () => undefined);
    const s = setup({ deleteRelayFile });
    s.spies.isFileStored.mockImplementation(async (id: string) => {
      if (id === 'eeeeeeee-5') throw new Error('offline');
      return false;
    });
    s.qc.setQueryData([...qk.chat, 'port', 'c1'], { messages: [{ id: 'm2', attachment_transfer_ids: ['dddddddd-4', 'eeeeeeee-5'] }] });
    expect(await s.ports.chat.deleteMessage('m2')).toMatchObject({ ok: true });
    expect(deleteRelayFile).not.toHaveBeenCalled();
  });

  it('does not file a second entry for a file the drawer already holds', async () => {
    const s = setup();
    s.spies.listFiles.mockResolvedValue([file('eeeeeeee-5')]);
    expect(await s.ports.chat.hideAttachment('m1', { id: 'eeeeeeee-5', name: 'a.png', mimeType: 'image/png', size: 3, kind: 'image', uri: null, transfer: 'ready' })).toMatchObject({ ok: true });
    expect(s.spies.addFile).not.toHaveBeenCalled();
    expect(s.spies.removeAttachment).toHaveBeenCalledWith('m1', 'eeeeeeee-5');
  });

  describe('an upload cancelled while its entry was being made', () => {
    async function cancelled(stored: () => Promise<boolean>) {
      const deleteRelayFile = jest.fn(async () => undefined);
      const s = setup({ deleteRelayFile });
      const abort = new AbortController();
      s.spies.addFile.mockImplementation(async () => {
        abort.abort();
        return file('cccccccc-3');
      });
      s.spies.isFileStored.mockImplementation(stored);
      const res = await s.ports.storage.upload({ name: 'a.png', uri: 'file:///a.png', mimeType: 'image/png', size: 3, kind: 'image' }, null, { signal: abort.signal });
      expect(res.ok).toBe(false);
      expect(s.spies.isFileStored).toHaveBeenCalledWith('cccccccc-3');
      return deleteRelayFile;
    }

    it('drops the relay copy once no entry holds it', async () => {
      expect(await cancelled(async () => false)).toHaveBeenCalledWith('cccccccc-3');
    });

    it('keeps the relay copy while the entry is still there', async () => {
      expect(await cancelled(async () => true)).not.toHaveBeenCalled();
    });

    it('keeps the relay copy when the server cannot be asked', async () => {
      expect(await cancelled(() => Promise.reject(new Error('offline')))).not.toHaveBeenCalled();
    });
  });
});

describe('files this phone sends back to other devices', () => {
  const T1 = '11111111-1111-4111-8111-111111111111';
  const T2 = '22222222-2222-4222-8222-222222222222';
  const asked = '2027-01-02T00:00:00.000Z';

  async function registered(prepare: (s: ReturnType<typeof setup>) => void) {
    const s = setup();
    prepare(s);
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    return s;
  }

  it('answers a pending request after registration', async () => {
    mockReceived.splice(0, mockReceived.length, received(T1, 3, 'a.jpg'));
    const s = await registered((s) => s.spies.listFiles.mockResolvedValue([file(T1, { restore_requested_at: asked })]));
    expect(s.spies.upload).toHaveBeenCalledTimes(1);
    expect(s.spies.upload).toHaveBeenCalledWith(expect.objectContaining({ retain: true }));
    expect(writeReceivedFile).toHaveBeenCalledWith('cccccccc-3', 'a.png', new Uint8Array([1, 2, 3]));
    expect(s.spies.completeRestore).toHaveBeenCalledWith(T1, 'cccccccc-3');
    await s.ports.storage.syncRestores();
    expect(s.spies.upload).toHaveBeenCalledTimes(1);
  });

  it('does not upload a copy that only shares the prefix or size', async () => {
    mockReceived.splice(0, mockReceived.length, received(T2, 3), received(T1, 2));
    const s = await registered((s) => s.spies.listFiles.mockResolvedValue([file(T1, { restore_requested_at: asked })]));
    await s.ports.storage.syncRestores({ retry: true });
    expect(s.spies.upload).not.toHaveBeenCalled();
  });

  it('answers nothing before this phone is registered', async () => {
    mockReceived.splice(0, mockReceived.length, received(T1, 3));
    const s = setup();
    s.spies.listFiles.mockResolvedValue([file(T1, { restore_requested_at: asked })]);
    await flush();
    await s.ports.storage.syncRestores();
    expect(s.spies.upload).not.toHaveBeenCalled();
  });

  it('answers a request that arrives later', async () => {
    mockReceived.splice(0, mockReceived.length, received(T1, 3));
    const s = await registered((s) => s.spies.listFiles.mockResolvedValue([file(T1)]));
    s.spies.listFiles.mockResolvedValue([file(T1, { restore_requested_at: asked })]);
    await s.qc.invalidateQueries({ queryKey: qk.storage });
    await flush();
    expect(s.spies.upload).toHaveBeenCalledTimes(1);
  });

  it('never answers for the previous account', async () => {
    mockReceived.splice(0, mockReceived.length, received(T1, 3));
    let finish: (bytes: Uint8Array) => void = () => undefined;
    jest.mocked(readLocalFile).mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const s = await registered((s) => s.spies.listFiles.mockResolvedValue([file(T1, { restore_requested_at: asked })]));
    s.authChange(null);
    s.authChange({ user: { id: 'u2', email: 'c@d.co' } });
    finish(new Uint8Array([1, 2, 3]));
    await flush();
    expect(s.spies.upload).not.toHaveBeenCalled();
  });

  it('takes back an upload nobody needs any more', async () => {
    mockReceived.splice(0, mockReceived.length, received(T1, 3));
    const s = await registered((s) => {
      s.spies.listFiles.mockResolvedValue([file(T1, { restore_requested_at: asked })]);
      s.spies.completeRestore.mockResolvedValue(null as never);
    });
    expect(s.spies.remove).toHaveBeenCalledWith('cccccccc-3');
  });

  it('aborts an upload under way when the account signs out', async () => {
    mockReceived.splice(0, mockReceived.length, received(T1, 3));
    let finish: (v: { id: string }) => void = () => undefined;
    const s = await registered((s) => {
      s.spies.listFiles.mockResolvedValue([file(T1, { restore_requested_at: asked })]);
      s.spies.upload.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    });
    const { signal } = s.spies.upload.mock.calls[0]![0] as { signal: AbortSignal };
    expect(signal.aborted).toBe(false);
    s.authChange(null);
    expect(signal.aborted).toBe(true);
    finish({ id: 'cccccccc-3' });
    await flush();
    expect(s.spies.completeRestore).not.toHaveBeenCalled();
  });

  it('does not complete a request while its copy cannot be written, and tries again later', async () => {
    mockReceived.splice(0, mockReceived.length, received(T1, 3));
    jest.mocked(writeReceivedFile).mockRejectedValueOnce(new Error('disk full'));
    const s = await registered((s) => s.spies.listFiles.mockResolvedValue([file(T1, { restore_requested_at: asked })]));
    expect(s.spies.completeRestore).not.toHaveBeenCalled();
    expect(s.spies.remove).toHaveBeenCalledWith('cccccccc-3');
    await s.ports.storage.syncRestores({ retry: true });
    expect(s.spies.completeRestore).toHaveBeenCalledWith(T1, 'cccccccc-3');
  });

  it('fails an upload whose own copy cannot be written, and takes the relay blob back', async () => {
    jest.mocked(writeReceivedFile).mockRejectedValueOnce(new Error('disk full'));
    const dropped = jest.fn(async (_id: string) => undefined);
    const s = setup({ deleteRelayFile: dropped });
    expect(await s.ports.storage.upload({ name: 'a.png', uri: 'file:///a.png', mimeType: 'image/png', size: 3, kind: 'image' }, null)).toMatchObject({ ok: false });
    expect(s.spies.addFile).not.toHaveBeenCalled();
    expect(dropped).toHaveBeenCalledWith('cccccccc-3');
  });

  it('asks for missing note pictures once per launch, after registration', async () => {
    mockReceived.splice(0, mockReceived.length);
    const ids = Array.from({ length: 201 }, (_, i) => `p${i}`);
    const s = setup();
    s.spies.listFiles.mockResolvedValue(ids.map((id) => file(id)));
    s.spies.pictureFileIds.mockResolvedValue(ids);
    await flush();
    expect(s.spies.requestRestores).not.toHaveBeenCalled();
    await s.ports.devices.ensureRegistered();
    await flush();
    expect(s.spies.requestRestores).toHaveBeenCalledTimes(1);
    expect(s.spies.requestRestores).toHaveBeenCalledWith(ids.slice(0, 200));
    s.authChange(null);
    s.authChange({ user: { id: 'u1', email: 'a@b.co' } });
    await s.ports.devices.ensureRegistered();
    await flush();
    expect(s.spies.ensureRegistered).toHaveBeenCalledTimes(2);
    expect(s.spies.requestRestores).toHaveBeenCalledTimes(1);
  });

  it('asks for note pictures again after a failed ask', async () => {
    const s = setup();
    s.spies.listFiles.mockResolvedValue([file('p1')]);
    s.spies.pictureFileIds.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(['p1']);
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    expect(s.spies.requestRestores).not.toHaveBeenCalled();
    s.authChange(null);
    s.authChange({ user: { id: 'u1', email: 'a@b.co' } });
    await s.ports.devices.ensureRegistered();
    await flush();
    expect(s.spies.requestRestores).toHaveBeenCalledWith(['p1']);
  });

  it('a copy under an older id is still a copy', async () => {
    mockReceived.splice(0, mockReceived.length, received(T1, 3));
    const s = await registered((s) => s.spies.listFiles.mockResolvedValue([file(T1, { id: 'f1' })]));
    await s.ports.storage.syncRestores();
    const moved = file(T2, { id: 'f1' });
    expect(await s.ports.storage.heldCopyUri(moved as never)).toBe(received(T1, 3).uri);
    expect(await s.ports.storage.heldCopyUri({ ...moved, id: 'other' } as never)).toBeNull();
  });

  it('asks another device for a file', async () => {
    const s = setup();
    expect(await s.ports.storage.requestRestore(T1)).toMatchObject({ ok: true });
    expect(s.spies.requestRestore).toHaveBeenCalledWith(T1);
  });
});

describe('a memo file moved into the drawer', () => {
  type Row = Record<string, unknown>;
  const TRANSFER = '11111111-1111-4111-8111-111111111111';

  /** The two tables the real chat and storage APIs read, in memory. `fail` makes one `table.verb` answer with an error. */
  function world() {
    const tables: Record<'messages' | 'storage_files', Row[]> = {
      messages: [{ id: 'm1', role: 'user', content: '', attachment_transfer_ids: [TRANSFER] }],
      storage_files: [],
    };
    const fail = new Set<string>();
    const errors: Record<string, object> = {};
    const from = (name: keyof typeof tables) => {
      let verb = 'select';
      let payload: Row = {};
      let one = false;
      const filters: ((r: Row) => boolean)[] = [];
      const run = () => {
        if (fail.has(`${name}.${verb}`)) return { data: null, error: errors[`${name}.${verb}`] ?? { message: 'offline' } };
        if (verb === 'insert') tables[name].push({ ...payload });
        const hit = verb === 'insert' ? [payload] : tables[name].filter((r) => filters.every((f) => f(r)));
        if (verb === 'update') hit.forEach((r) => Object.assign(r, payload));
        if (verb === 'delete') tables[name] = tables[name].filter((r) => !hit.includes(r));
        return { data: one ? (hit[0] ?? null) : hit, error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q,
        order: () => q,
        range: () => q,
        limit: () => q,
        insert: (row: Row) => ((verb = 'insert'), (payload = row), q),
        update: (row: Row) => ((verb = 'update'), (payload = row), q),
        delete: () => ((verb = 'delete'), q),
        eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
        contains: (k: string, v: unknown[]) => (filters.push((r) => v.every((x) => (r[k] as unknown[]).includes(x))), q),
        single: () => ((one = true), q),
        maybeSingle: () => ((one = true), q),
        then: (done: (v: unknown) => unknown, failed?: (e: unknown) => unknown) => Promise.resolve().then(run).then(done, failed),
      };
      return q;
    };
    const remove = jest.fn(async () => undefined);
    const ctx = { supabase: { from }, relay: { remove }, userId: async () => 'u1', newId: () => 'f1', language: () => 'ko', now: () => 0 } as never;
    const client = {
      ctx,
      supabase: { from },
      auth: { getSession: () => Promise.resolve(null), onAuthStateChange: () => () => undefined },
      storage: createStorageApi(ctx),
      chat: createChatApi(ctx, {} as never),
      devices: { list: async () => [] },
      live: { getSnapshot: () => ({ shared: {}, runs: {}, order: [] }), subscribe: () => () => undefined },
      flags: SHIPPED_FLAGS,
      realtime: { addListener: () => () => undefined },
      keyStore: { getDeviceKey: () => Promise.resolve(null) },
    } as unknown as TarryClient;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(qc);
    return { tables, fail, errors, remove, client, ports: createClientPorts({ client, queryClient: qc, initialDeviceId: null }) };
  }

  const attachment = { id: TRANSFER, name: 'a.png', mimeType: 'image/png', size: 3, kind: 'image' as const, uri: null, transfer: 'ready' as const };
  const referenced = (w: ReturnType<typeof world>) => w.tables.messages.some((m) => (m.attachment_transfer_ids as string[]).includes(TRANSFER));

  it('goes into the chosen folder, and deleting it there removes the server copy once', async () => {
    const w = world();
    expect(await w.ports.chat.hideAttachment('m1', attachment, 'folder-1')).toMatchObject({ ok: true });
    expect(w.tables.storage_files).toMatchObject([{ transfer_id: TRANSFER, folder_id: 'folder-1' }]);
    expect(referenced(w)).toBe(false);
    expect(w.remove).not.toHaveBeenCalled();
    expect(await w.ports.storage.deleteFile('f1')).toMatchObject({ ok: true });
    expect(w.remove).toHaveBeenCalledTimes(1);
    expect(w.remove).toHaveBeenCalledWith(TRANSFER);
  });

  it('is not filed again when its entry has moved on to a newer upload', async () => {
    const w = world();
    w.tables.storage_files.push({ id: 'f0', transfer_id: '22222222-2222-4222-8222-222222222222', origin_transfer_id: TRANSFER, folder_id: null });
    w.fail.add('storage_files.insert');
    expect(await w.ports.chat.hideAttachment('m1', attachment, 'folder-1')).toMatchObject({ ok: true });
    expect(w.tables.storage_files).toHaveLength(1);
    expect(referenced(w)).toBe(false);
  });

  it('counts as filed when the server says an entry already exists', async () => {
    const w = world();
    w.fail.add('storage_files.insert');
    w.errors['storage_files.insert'] = { code: '23505', message: 'duplicate key value violates unique constraint' };
    expect(await w.ports.chat.hideAttachment('m1', attachment, 'folder-1')).toMatchObject({ ok: true });
    expect(referenced(w)).toBe(false);
  });

  it('stays in the drawer and the memo when taking it off the memo fails', async () => {
    const w = world();
    w.fail.add('messages.delete');
    expect((await w.ports.chat.hideAttachment('m1', attachment, 'folder-1')).ok).toBe(false);
    expect(w.tables.storage_files).toMatchObject([{ transfer_id: TRANSFER, folder_id: 'folder-1' }]);
    expect(referenced(w)).toBe(true);
    expect(w.remove).not.toHaveBeenCalled();
  });

  it('stays in the memo when filing it fails', async () => {
    const w = world();
    w.fail.add('storage_files.insert');
    expect((await w.ports.chat.hideAttachment('m1', attachment, 'folder-1')).ok).toBe(false);
    expect(w.tables.storage_files).toEqual([]);
    expect(referenced(w)).toBe(true);
    expect(w.remove).not.toHaveBeenCalled();
  });
});

describe('the puppy', () => {
  it('is taken off the phone when the account is deleted', async () => {
    const { ports } = setup();
    await flush();
    await ports.pet.care('feed');
    expect(store.has('tarry.pet.record.u1')).toBe(true);
    await ports.profile.deleteAccount('password1');
    expect(store.has('tarry.pet.record.u1')).toBe(false);
  });

  it('is forgotten only after the sign-out, so that nothing writes it again under the deleted account', async () => {
    const { ports, spies } = setup();
    await flush();
    await ports.pet.care('feed');
    // an app brought to the front in between reads the record, and would make a new one of a forgotten one
    let atSignOut: boolean | null = null;
    spies.signOut.mockImplementationOnce(async () => {
      atSignOut = store.has('tarry.pet.record.u1');
    });
    await ports.profile.deleteAccount('password1');
    expect(atSignOut).toBe(true);
    expect(store.has('tarry.pet.record.u1')).toBe(false);
  });
});

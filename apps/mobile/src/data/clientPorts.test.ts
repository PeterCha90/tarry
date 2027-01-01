/** The registration, AI, storage and bookmark wiring of the real ports, on a stubbed client. */
import { QueryClient } from '@tanstack/react-query';
import { TarryError, createChatApi, createStorageApi, type TarryClient } from '@tarry/client';
import { qk } from '@tarry/client/react';
import { createClientPorts } from './clientPorts';
import { registerForPush } from '@/native/push';

const push = jest.requireMock('expo-notifications') as { getDevicePushTokenAsync: jest.Mock; unregisterForNotificationsAsync: jest.Mock };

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
    missing: jest.fn(async (ids: readonly string[]) => [...ids]),
    restore: jest.fn(async (id: string) => ({ id })),
    usage: jest.fn(async () => ({ usedBytes: 5, quotaBytes: 10 })),
    create: jest.fn(async () => ({ id: 'b1', url: 'https://a.co', title: null })),
    fillPreview: jest.fn(() => new Promise<unknown>(() => undefined)),
    listBookmarks: jest.fn(async () => []),
    listFiles: jest.fn(async () => [file('aaaaaaaa-1'), file('bbbbbbbb-2')]),
    // an entry past the server's row cap: the drawer holds it although `listFiles` does not show it
    isFileStored: jest.fn(async (id: string) => ['aaaaaaaa-1', 'bbbbbbbb-2', 'eeeeeeee-5'].includes(id)),
    addFile: jest.fn(async () => file('cccccccc-3')),
    send: jest.fn(async () => ({ transferId: 'cccccccc-3' })),
    removeAttachment: jest.fn(async () => undefined),
    update: jest.fn(async (_id: string, _patch: object) => device('d1')),
    signOut: jest.fn(async () => undefined),
    sessionUser: jest.fn(async () => 'u1'),
  };
  const client = {
    ctx: { newId: () => 'id1', userId: spies.sessionUser, relay: { missing: spies.missing, restore: spies.restore } },
    auth: {
      signOut: spies.signOut,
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
    storage: namespace({ listFiles: spies.listFiles, isFileStored: spies.isFileStored, addFile: spies.addFile, usage: spies.usage }),
    bookmarks: namespace({ create: spies.create, fillPreview: spies.fillPreview, list: spies.listBookmarks }),
    live: { getSnapshot: () => ({ shared: {}, runs: {}, order: [] }), subscribe: () => () => undefined },
    keyStore: { getDeviceKey: () => Promise.resolve(null) },
    realtime: { addListener: () => () => undefined },
    supabase: { auth: { signOut: spies.localSignOut } },
    files: namespace({ send: spies.send }),
    chat: namespace({ removeAttachment: spies.removeAttachment }),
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
  const ports = createClientPorts({ client, queryClient: qc, initialDeviceId: null, ...(options.deleteRelayFile ? { deleteRelayFile: options.deleteRelayFile } : {}) });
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

  it('does not file a second entry for a file the drawer holds past the row cap', async () => {
    const s = setup();
    expect(await s.ports.chat.hideAttachment('m1', { id: 'eeeeeeee-5', name: 'a.png', mimeType: 'image/png', size: 3, kind: 'image', uri: null, transfer: 'ready' })).toMatchObject({ ok: true });
    expect(s.spies.addFile).not.toHaveBeenCalled();
    expect(s.spies.removeAttachment).toHaveBeenCalledWith('m1', 'eeeeeeee-5');
  });

  it('stops calling a file missing once the server has it again', async () => {
    const s = setup();
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    const notFound = () => s.ports.storage.state.getSnapshot().notFound;
    expect(notFound()).toEqual(['bbbbbbbb-2']);
    // still missing
    await s.qc.invalidateQueries();
    await flush();
    expect(notFound()).toEqual(['bbbbbbbb-2']);
    // another device uploaded it again
    s.spies.missing.mockResolvedValue([]);
    await s.qc.invalidateQueries();
    await flush();
    expect(notFound()).toEqual([]);
  });

  it('a restore by another device shows in the transfers list alone', async () => {
    const s = setup();
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    expect(s.ports.storage.state.getSnapshot().notFound).toEqual(['bbbbbbbb-2']);
    s.spies.missing.mockResolvedValue([]);
    // the same transfer id comes back, so the storage row does not change
    s.qc.setQueryData([...qk.files, 'list'], []);
    await flush();
    expect(s.ports.storage.state.getSnapshot().notFound).toEqual([]);
  });

  it('asks again when the drawer is opened', async () => {
    const s = setup();
    await flush();
    await s.ports.devices.ensureRegistered();
    await flush();
    expect(s.ports.storage.state.getSnapshot().notFound).toEqual(['bbbbbbbb-2']);
    s.spies.missing.mockResolvedValue([]);
    s.watch(s.ports.storage.state);
    await flush();
    expect(s.ports.storage.state.getSnapshot().notFound).toEqual([]);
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

  it('says the drawer is full and files nothing', async () => {
    const s = setup();
    s.spies.send.mockRejectedValue(new TarryError('quota_exceeded', 'quota_exceeded'));
    const res = await s.ports.storage.upload({ name: 'a.png', uri: 'file:///a.png', mimeType: 'image/png', size: 3, kind: 'image' }, null);
    expect(res).toEqual({ ok: false, error: '저장 공간이 가득 찼어요. 파일을 지운 뒤 다시 올려 주세요.' });
    expect(s.spies.addFile).not.toHaveBeenCalled();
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
    const from = (name: keyof typeof tables) => {
      let verb = 'select';
      let payload: Row = {};
      let one = false;
      const filters: ((r: Row) => boolean)[] = [];
      const run = () => {
        if (fail.has(`${name}.${verb}`)) return { data: null, error: { message: 'offline' } };
        if (verb === 'insert') tables[name].push({ ...payload });
        const hit = verb === 'insert' ? [payload] : tables[name].filter((r) => filters.every((f) => f(r)));
        if (verb === 'update') hit.forEach((r) => Object.assign(r, payload));
        if (verb === 'delete') tables[name] = tables[name].filter((r) => !hit.includes(r));
        return { data: one ? (hit[0] ?? null) : hit, error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q,
        order: () => q,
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
      realtime: { addListener: () => () => undefined },
      keyStore: { getDeviceKey: () => Promise.resolve(null) },
    } as unknown as TarryClient;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(qc);
    return { tables, fail, remove, client, ports: createClientPorts({ client, queryClient: qc, initialDeviceId: null }) };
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

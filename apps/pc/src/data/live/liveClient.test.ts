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

function setup() {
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
  const sdk = {
    supabase: { auth: { getSession: async () => ({ data: { session } }), signOut }, from: () => query },
    auth: {
      getSession: async () => session,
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
    storage: { listFiles: async () => [] },
    dispose: async () => undefined,
  };
  const map = new Map<string, string>();
  const setTrayCoreVisible = vi.fn(async () => undefined);
  let runtimeEvent: (e: RuntimeEvent) => void = () => undefined;
  const native = {
    ...createBrowserNative(),
    setTrayCoreVisible,
    runtimeStart: vi.fn(async () => undefined),
    onRuntimeEvent: async (cb: typeof runtimeEvent) => ((runtimeEvent = cb), () => undefined),
  };
  handle = createLiveClient({
    env: { supabaseUrl: 'http://supabase.test', anonKey: 'k', relayUrl: '' },
    native,
    storage: { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) },
    sdk: sdk as never,
  });
  const client = handle.client;
  // the screens would be subscribed
  client.core.subscribe(() => undefined);
  client.devices.subscribe(() => undefined);
  return { client, sdk, map, native, emit: (e: RuntimeEvent) => runtimeEvent(e), runtime: handle.runtime, signOut, setTrayCoreVisible, setDevices: (d: Device[]) => (devices = d), qc: handle.queryClient };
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
});


import { AppState } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';
import { createMockPorts, type MockOptions } from '@/data/mock';
import { TarryDataProvider } from '@/data/hooks';
import type { TarryPorts } from '@/data/ports';
import { createStore } from '@/data/store';
import { ClientEffects, shouldAutoReceive } from './ClientEffects';
import { PUSH_OFF_OWED_KEY, unregisterPush } from './push';

const secureStore = (globalThis as unknown as { __secureStore: Map<string, string> }).__secureStore;
const native = jest.requireMock('expo-notifications') as { getDevicePushTokenAsync: jest.Mock; unregisterForNotificationsAsync: jest.Mock };

const mockRuntime = {
  relay: null,
  fileKey: null,
  client: {
    supabase: { auth: { startAutoRefresh: jest.fn(async () => undefined), stopAutoRefresh: jest.fn(async () => undefined) } },
    devices: { heartbeat: jest.fn(async () => '') },
  },
};
jest.mock('@/data/provider', () => ({
  ...jest.requireActual('@/data/provider'),
  useClientRuntime: () => mockRuntime,
}));

const listeners: ((s: string) => void)[] = [];
beforeEach(() => {
  listeners.length = 0;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, l) => {
    listeners.push(l as (s: string) => void);
    return { remove: () => undefined } as never;
  });
});
afterEach(() => jest.restoreAllMocks());
const toFront = () => act(async () => listeners.forEach((l) => l('active')));

async function mount(options: MockOptions, prepare: (ports: TarryPorts) => void) {
  const { ports } = createMockPorts({ signedIn: true, latencyMs: 0, ...options });
  prepare(ports);
  await render(
    <TarryDataProvider ports={ports}>
      <ClientEffects />
    </TarryDataProvider>,
  );
  return ports;
}

describe('what is fetched by itself', () => {
  const in48h = new Date(Date.now() + 48 * 3_600_000).toISOString();
  it('leaves kept files on the server', () => {
    expect(shouldAutoReceive({ expires_at: '9999-12-31T00:00:00.000Z', file_name: 'a.png', mime_type: 'image/png' })).toBe(false);
    expect(shouldAutoReceive({ expires_at: in48h, file_name: 'a.png', mime_type: 'image/png' })).toBe(true);
    expect(shouldAutoReceive({ expires_at: in48h, file_name: 'a.zip', mime_type: 'application/zip' })).toBe(false);
  });
});

describe('push token', () => {
  it('is saved once when this phone gets its device id', async () => {
    const update = jest.fn(async () => undefined);
    const ports = await mount({}, (p) => {
      const state = createStore({ ...p.devices.state.getSnapshot(), thisDeviceId: null as string | null });
      p.devices.state = state;
      p.devices.ensureRegistered = async () => state.update((s) => ({ ...s, thisDeviceId: 'this-phone' }));
      p.devices.updatePushToken = update;
    });
    // mounted without a device id: the effects register this phone themselves
    await waitFor(() => expect(update).toHaveBeenCalledWith('apns:abc123'));
    await toFront();
    await act(async () => ports.devices.ensureRegistered());
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('is saved again when the same phone signs back in during one run', async () => {
    const update = jest.fn(async () => undefined);
    const auth = createStore(createMockPorts({ signedIn: true }).ports.auth.state.getSnapshot());
    const signedIn = auth.getSnapshot();
    await mount({}, (p) => {
      p.auth.state = auth;
      p.devices.ensureRegistered = async () => undefined;
      p.devices.updatePushToken = update;
    });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    await act(async () => auth.set({ status: 'signedOut', session: null }));
    expect(update).toHaveBeenCalledTimes(1);
    await act(async () => auth.set(signedIn));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  });
});

describe('an unregistration that outlasts the wait', () => {
  // Android: `deleteToken` can take longer than a registration waits for it, and then takes the fetched token with it
  const run = async (signedInWhenItSettles: boolean) => {
    secureStore.clear();
    native.getDevicePushTokenAsync.mockReset().mockResolvedValueOnce({ data: 'doomed' }).mockResolvedValue({ data: 'fresh' });
    let finish = () => undefined as void;
    native.unregisterForNotificationsAsync.mockReset().mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve))).mockResolvedValue(undefined);
    const update = jest.fn(async () => undefined);
    const auth = createStore(createMockPorts({ signedIn: true }).ports.auth.state.getSnapshot());
    jest.useFakeTimers();
    try {
      void unregisterPush();
      await mount({}, (p) => {
        p.auth.state = auth;
        p.devices.ensureRegistered = async () => undefined;
        p.devices.updatePushToken = update;
      });
      await act(() => jest.advanceTimersByTimeAsync(3000));
      expect(update.mock.calls).toEqual([['apns:doomed']]);
      if (!signedInWhenItSettles) await act(async () => auth.set({ status: 'signedOut', session: null }));
      await act(async () => {
        finish();
        await jest.advanceTimersByTimeAsync(0);
      });
    } finally {
      jest.useRealTimers();
    }
    return update;
  };

  it('has the token fetched and saved again once it settles', async () => {
    const update = await run(true);
    expect(update.mock.calls).toEqual([['apns:doomed'], ['apns:fresh']]);
    expect(native.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
  });

  it('unregisters once more instead when nobody is signed in by then', async () => {
    const update = await run(false);
    expect(update).toHaveBeenCalledTimes(1);
    expect(native.getDevicePushTokenAsync).toHaveBeenCalledTimes(1);
    expect(native.unregisterForNotificationsAsync).toHaveBeenCalledTimes(2);
  });
});

describe('late unregistrations one after another', () => {
  it('lead to one follow-up registration per sign-in, not a chain of them', async () => {
    secureStore.clear();
    native.getDevicePushTokenAsync.mockReset().mockResolvedValue({ data: 'abc' });
    const ends: { fail(): void; finish(): void }[] = [];
    native.unregisterForNotificationsAsync.mockReset().mockImplementation(
      () => new Promise<void>((resolve, reject) => ends.push({ finish: resolve, fail: () => reject(new Error('offline')) })),
    );
    const update = jest.fn(async () => undefined);
    const auth = createStore(createMockPorts({ signedIn: true }).ports.auth.state.getSnapshot());
    const signedIn = auth.getSnapshot();
    const settle = (end: () => void) =>
      act(async () => {
        end();
        await jest.advanceTimersByTimeAsync(0);
      });
    jest.useFakeTimers();
    try {
      void unregisterPush();
      await mount({}, (p) => {
        p.auth.state = auth;
        p.devices.ensureRegistered = async () => undefined;
        p.devices.updatePushToken = update;
      });
      await act(() => jest.advanceTimersByTimeAsync(3000));
      // it failed, so the follow-up registration starts another, which outlasts the wait as well
      await settle(ends[0]!.fail);
      await act(() => jest.advanceTimersByTimeAsync(3000));
      expect(update).toHaveBeenCalledTimes(2);
      await settle(ends[1]!.finish);
      await act(() => jest.advanceTimersByTimeAsync(3000));
      expect(ends).toHaveLength(2);
      expect(native.getDevicePushTokenAsync).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenCalledTimes(2);

      // the next sign-in has its own follow-up
      await act(async () => auth.set({ status: 'signedOut', session: null }));
      void unregisterPush();
      await act(async () => auth.set(signedIn));
      await act(() => jest.advanceTimersByTimeAsync(3000));
      expect(update).toHaveBeenCalledTimes(3);
      await settle(ends[2]!.finish);
    } finally {
      jest.useRealTimers();
    }
    expect(ends).toHaveLength(3);
    expect(update).toHaveBeenCalledTimes(4);
  });
});

describe('coming to the front while signed out', () => {
  it('retries an owed unregistration', async () => {
    secureStore.clear();
    native.unregisterForNotificationsAsync.mockReset().mockResolvedValue(undefined);
    const auth = createStore(createMockPorts({ signedIn: true }).ports.auth.state.getSnapshot());
    await mount({}, (p) => {
      p.auth.state = auth;
      p.devices.ensureRegistered = async () => undefined;
    });
    secureStore.set(PUSH_OFF_OWED_KEY, '1');
    await toFront();
    expect(native.unregisterForNotificationsAsync).not.toHaveBeenCalled();

    await act(async () => auth.set({ status: 'signedOut', session: null }));
    await toFront();
    await waitFor(() => expect(secureStore.has(PUSH_OFF_OWED_KEY)).toBe(false));
    expect(native.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
    await toFront();
    expect(native.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
  });
});

describe('registration', () => {
  const withStatus = (registration: 'pending' | 'ready' | 'limit' | 'failed', ensure: jest.Mock) => (p: TarryPorts) => {
    const state = createStore({ ...p.devices.state.getSnapshot(), registration });
    p.devices.state = state;
    p.devices.ensureRegistered = ensure;
  };

  it('is asked for after sign-in', async () => {
    const ensure = jest.fn(async () => undefined);
    await mount({}, withStatus('pending', ensure));
    await waitFor(() => expect(ensure).toHaveBeenCalledTimes(1));
  });

  it.each(['failed', 'limit'] as const)('is tried again when the app comes to the front after "%s"', async (status) => {
    const ensure = jest.fn(async () => undefined);
    await mount({}, withStatus(status, ensure));
    ensure.mockClear();
    await toFront();
    expect(ensure).toHaveBeenCalledTimes(1);
  });

  it('is left alone once it is ready', async () => {
    const ensure = jest.fn(async () => undefined);
    await mount({}, withStatus('ready', ensure));
    ensure.mockClear();
    await toFront();
    expect(ensure).not.toHaveBeenCalled();
  });

  it('is not asked for while signed out', async () => {
    const ensure = jest.fn(async () => undefined);
    await mount({ signedIn: false }, withStatus('pending', ensure));
    await toFront();
    expect(ensure).not.toHaveBeenCalled();
  });
});

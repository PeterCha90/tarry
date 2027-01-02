import { createSecureAuthStorage, createSecureKeyStore, DEVICE_KEY_STORAGE_KEY, clearDeviceKey } from './keyStore';
import { normalizeCodeInput } from './pairing';
import * as Notifications from 'expo-notifications';
import { act, renderHook } from '@testing-library/react-native';
import { router } from 'expo-router';
import { routeForNotificationData, useNotificationRouting } from './notificationRouting';
import { MAX_FILE_BYTES, checkFileSize, formatBytes } from './filePicker';
import { registerForPush, retryOwedUnregister, unregisterPush } from './push';
import { createReactNativeCryptoProvider } from './rnCrypto';
import { decryptBytes, encryptBytes } from '@tarry/relay/crypto';

const store = (globalThis as unknown as { __secureStore: Map<string, string> }).__secureStore;

describe('device key store (SecureStore)', () => {
  beforeEach(() => store.clear());

  it('persists the record and survives a new instance', async () => {
    const a = createSecureKeyStore();
    expect(await a.getDeviceKey()).toBeNull();
    await a.setDeviceKey({ deviceId: null, secretKey: 'sk', publicKey: 'pk' });
    await a.setDeviceKey({ deviceId: 'dev-1', secretKey: 'sk', publicKey: 'pk' });
    const b = createSecureKeyStore();
    expect(await b.getDeviceKey()).toEqual({ deviceId: 'dev-1', secretKey: 'sk', publicKey: 'pk' });
  });

  it('ignores a corrupt keychain value and clears the secret', async () => {
    store.set(DEVICE_KEY_STORAGE_KEY, '{nope');
    expect(await createSecureKeyStore().getDeviceKey()).toBeNull();
    store.set(DEVICE_KEY_STORAGE_KEY, JSON.stringify({ deviceId: 'x', secretKey: 's', publicKey: 'p' }));
    await clearDeviceKey();
    expect(store.has(DEVICE_KEY_STORAGE_KEY)).toBe(false);
  });
});

describe('auth session storage (chunked SecureStore)', () => {
  beforeEach(() => store.clear());

  it('round-trips a value bigger than one chunk and removes every piece', async () => {
    const s = createSecureAuthStorage();
    const big = JSON.stringify({ access_token: 'a'.repeat(5000), user: { id: 'u' } });
    await s.setItem('sb-tarry-auth-token', big);
    expect([...store.keys()].length).toBeGreaterThan(2);
    expect(await s.getItem('sb-tarry-auth-token')).toBe(big);
    await s.setItem('sb-tarry-auth-token', 'short');
    expect(await s.getItem('sb-tarry-auth-token')).toBe('short');
    expect([...store.keys()].length).toBe(2);
    await s.removeItem('sb-tarry-auth-token');
    expect([...store.keys()].length).toBe(0);
    expect(await s.getItem('sb-tarry-auth-token')).toBeNull();
  });
});

describe('React Native AES-GCM provider for the relay', () => {
  it('encrypts and decrypts across chunks and rejects tampering', async () => {
    const provider = createReactNativeCryptoProvider();
    const key = new Uint8Array(32).fill(7);
    const plain = new Uint8Array(2500).map((_, i) => i % 251);
    const sealed = await encryptBytes(key, plain, { provider, chunkSize: 1000 });
    expect(sealed.length).toBe(16 + 2500 + 3 * 16);
    expect(await decryptBytes(key, sealed, { provider })).toEqual(plain);
    const tampered = sealed.slice();
    tampered[40] = (tampered[40] ?? 0) ^ 1;
    await expect(decryptBytes(key, tampered, { provider })).rejects.toThrow();
  });
});

describe('code input', () => {
  it('normalizes typed input to at most 6 digits', () => {
    expect(normalizeCodeInput('12 34-56789')).toBe('123456');
  });
});

describe('notification routing', () => {
  it('maps a payload to a screen; without AI anything else lands on Todo', () => {
    expect(routeForNotificationData({ target_type: 'todo', target_id: 'abc' }, true)).toEqual({ pathname: '/todo', params: { highlight: 'abc' } });
    expect(routeForNotificationData({ target_type: 'todo', target_id: 't1' }, false)).toEqual({ pathname: '/todo', params: { highlight: 't1' } });
    expect(routeForNotificationData({ target_type: 'event', target_id: 'e1', start_at: '2026-12-08T05:00:00Z' }, false)).toEqual({ pathname: '/calendar', params: { highlight: 'e1', date: '2026-12-08' } });
    expect(routeForNotificationData({ type: 'chat' }, true)).toBe('/');
    expect(routeForNotificationData({ type: 'chat' }, false)).toBe('/todo');
    expect(routeForNotificationData({}, true)).toBe('/');
    expect(routeForNotificationData({}, false)).toBe('/todo');
    expect(routeForNotificationData(undefined, true)).toBe('/');
  });

  const response = { notification: { request: { content: { data: {} } } } };
  const navigate = router.navigate as jest.Mock;
  const last = Notifications.getLastNotificationResponse as jest.Mock;

  const clear = Notifications.clearLastNotificationResponse as jest.Mock;

  beforeEach(() => {
    navigate.mockClear();
    clear.mockClear();
    last.mockReturnValue(null);
    // like the real module: the last tap stays readable until it is cleared
    clear.mockImplementation(() => last.mockReturnValue(null));
  });

  it('holds a tap until it is known whether AI is on, then routes it once', async () => {
    last.mockReturnValue(response);
    const hook = await renderHook(({ ai }: { ai: boolean | null }) => useNotificationRouting(true, ai), { initialProps: { ai: null as boolean | null } });
    expect(navigate).not.toHaveBeenCalled();
    await hook.rerender({ ai: false });
    expect(navigate.mock.calls).toEqual([['/todo']]);
    // AI switched on later does not replay the old tap
    await hook.rerender({ ai: true });
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('routes a tap at once when AI is already known', async () => {
    const add = Notifications.addNotificationResponseReceivedListener as jest.Mock;
    add.mockClear();
    await renderHook(() => useNotificationRouting(true, true));
    await act(async () => add.mock.calls[0]![0](response));
    expect(navigate.mock.calls).toEqual([['/']]);
    // a tap heard live is also kept as the last one: it must not come back at the next sign-in
    expect(clear).toHaveBeenCalled();
  });

  it('drops a held tap when the account signs out', async () => {
    last.mockReturnValue(response);
    const hook = await renderHook((p: { on: boolean; ai: boolean | null }) => useNotificationRouting(p.on, p.ai), { initialProps: { on: true, ai: null as boolean | null } });
    await hook.rerender({ on: false, ai: null });
    await hook.rerender({ on: true, ai: true });
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('file limits (FILE-7)', () => {
  it('rejects files over 100MB', () => {
    expect(checkFileSize(MAX_FILE_BYTES).ok).toBe(true);
    const over = checkFileSize(MAX_FILE_BYTES + 1);
    expect(over.ok).toBe(false);
    expect(formatBytes(1536)).toBe('2KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0MB');
  });
});

describe('push registration', () => {
  it("returns the phone's own token, tagged with the service that delivers it", async () => {
    expect(await registerForPush()).toEqual({ status: 'granted', token: 'apns:abc123' });
  });

  it('tags an Android token for Firebase', async () => {
    const rn = jest.requireActual('react-native') as { Platform: { OS: string } };
    const before = rn.Platform.OS;
    rn.Platform.OS = 'android';
    try {
      expect(await registerForPush()).toEqual({ status: 'granted', token: 'fcm:abc123' });
    } finally {
      rn.Platform.OS = before;
    }
  });

  it('finishes an unregistration that failed before it takes a token again', async () => {
    const n = jest.requireMock('expo-notifications') as { getDevicePushTokenAsync: jest.Mock; unregisterForNotificationsAsync: jest.Mock };
    n.getDevicePushTokenAsync.mockClear();
    n.unregisterForNotificationsAsync.mockClear();
    // Android cannot delete its token without a network
    n.unregisterForNotificationsAsync.mockRejectedValueOnce(new Error('offline'));
    await expect(unregisterPush()).resolves.toBeUndefined();

    expect(await registerForPush()).toEqual({ status: 'granted', token: 'apns:abc123' });
    expect(n.unregisterForNotificationsAsync).toHaveBeenCalledTimes(2);
    expect(n.unregisterForNotificationsAsync.mock.invocationCallOrder[1]!).toBeLessThan(n.getDevicePushTokenAsync.mock.invocationCallOrder[0]!);

    // done: nothing left to retry
    await retryOwedUnregister();
    expect(n.unregisterForNotificationsAsync).toHaveBeenCalledTimes(2);
  });

  it('retries an owed unregistration, and waits only so long for one that hangs', async () => {
    const n = jest.requireMock('expo-notifications') as { unregisterForNotificationsAsync: jest.Mock };
    n.unregisterForNotificationsAsync.mockClear();
    n.unregisterForNotificationsAsync.mockRejectedValueOnce(new Error('offline'));
    await unregisterPush();
    let finish = () => undefined as void;
    n.unregisterForNotificationsAsync.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    jest.useFakeTimers();
    try {
      void retryOwedUnregister();
      await jest.advanceTimersByTimeAsync(0);
      expect(n.unregisterForNotificationsAsync).toHaveBeenCalledTimes(2);
      const registration = registerForPush();
      await jest.advanceTimersByTimeAsync(3000);
      // told that the unregistration is still running
      expect(await registration).toEqual({ status: 'granted', token: 'apns:abc123', late: expect.any(Promise) });
    } finally {
      jest.useRealTimers();
      finish();
    }
  });

  it('saves nothing when the permission is refused or the token cannot be read', async () => {
    const n = jest.requireMock('expo-notifications') as { getPermissionsAsync: jest.Mock; requestPermissionsAsync: jest.Mock; getDevicePushTokenAsync: jest.Mock };
    n.getPermissionsAsync.mockResolvedValueOnce({ status: 'undetermined' });
    n.requestPermissionsAsync.mockResolvedValueOnce({ status: 'denied' });
    expect(await registerForPush()).toEqual({ status: 'denied' });
    n.getDevicePushTokenAsync.mockRejectedValueOnce(new Error('no google-services.json'));
    expect(await registerForPush()).toEqual({ status: 'unavailable', reason: 'no google-services.json' });
  });
});

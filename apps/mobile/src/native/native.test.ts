import { createSecureAuthStorage, createSecureKeyStore, DEVICE_KEY_STORAGE_KEY, clearDeviceKey } from './keyStore';
import { normalizeCodeInput, parsePairingPayload } from './pairing';
import { routeForNotificationData } from './notificationRouting';
import { MAX_FILE_BYTES, checkFileSize, formatBytes } from './filePicker';
import { registerForPush } from './push';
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

describe('pairing payload parsing', () => {
  it.each([
    ['123456', '123456'],
    [' 123456\n', '123456'],
    ['tarry://pair?code=654321', '654321'],
    ['https://tarry.app/pair?code=222333', null],
    ['{"code":"010203"}', null],
    ['12345', null],
    ['hello', null],
    ['tarry://pair?code=12', null],
  ])('%s -> %s', (raw, expected) => {
    expect(parsePairingPayload(raw)).toBe(expected);
  });

  it('normalizes typed input to at most 6 digits', () => {
    expect(normalizeCodeInput('12 34-56789')).toBe('123456');
  });
});

describe('notification routing', () => {
  it('routes todo, event and default taps', () => {
    expect(routeForNotificationData({ target_type: 'todo', target_id: 'abc' })).toEqual({ pathname: '/todo', params: { highlight: 'abc' } });
    expect(routeForNotificationData({ target_type: 'event', target_id: 'e1', start_at: '2026-12-08T05:00:00Z' })).toEqual({ pathname: '/calendar', params: { highlight: 'e1', date: '2026-12-08' } });
    expect(routeForNotificationData({ type: 'chat' })).toBe('/');
    expect(routeForNotificationData(undefined)).toBe('/');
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

  it('saves nothing when the permission is refused or the token cannot be read', async () => {
    const n = jest.requireMock('expo-notifications') as { getPermissionsAsync: jest.Mock; requestPermissionsAsync: jest.Mock; getDevicePushTokenAsync: jest.Mock };
    n.getPermissionsAsync.mockResolvedValueOnce({ status: 'undetermined' });
    n.requestPermissionsAsync.mockResolvedValueOnce({ status: 'denied' });
    expect(await registerForPush()).toEqual({ status: 'denied' });
    n.getDevicePushTokenAsync.mockRejectedValueOnce(new Error('no google-services.json'));
    expect(await registerForPush()).toEqual({ status: 'unavailable', reason: 'no google-services.json' });
  });
});

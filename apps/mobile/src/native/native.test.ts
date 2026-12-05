import { verifyJobSignature } from '@tarry/shared';
import { DEVICE_KEY_STORAGE_KEY, __resetDeviceKeyCache, clearDeviceKey, getDevicePublicKey, getOrCreateDeviceKey, signJobWithDeviceKey } from './deviceKey';
import { normalizeCodeInput, parsePairingPayload } from './pairing';
import { routeForNotificationData } from './notificationRouting';
import { MAX_FILE_BYTES, checkFileSize, formatBytes } from './filePicker';
import { registerForPush } from './push';

const store = (globalThis as unknown as { __secureStore: Map<string, string> }).__secureStore;

describe('device key (SecureStore + Ed25519)', () => {
  beforeEach(() => {
    store.clear();
    __resetDeviceKeyCache();
  });

  it('generates once, stores in SecureStore and reuses it', async () => {
    const a = await getOrCreateDeviceKey();
    expect(store.get(DEVICE_KEY_STORAGE_KEY)).toBe(a.secretKey);
    __resetDeviceKeyCache();
    const b = await getOrCreateDeviceKey();
    expect(b).toEqual(a);
  });

  it('signs jobs that the runtime-side verifier accepts, and rejects tampering', async () => {
    const job = { id: 'job-1', message_id: 'msg-1', kind: 'chat', payload: { prompt: '안녕', engine: 'codex' } };
    const sig = await signJobWithDeviceKey(job);
    const pub = await getDevicePublicKey();
    expect(verifyJobSignature(job, sig, pub)).toBe(true);
    // jsonb reorders keys: canonical hashing must make the order irrelevant.
    expect(verifyJobSignature({ ...job, payload: { engine: 'codex', prompt: '안녕' } }, sig, pub)).toBe(true);
    expect(verifyJobSignature({ ...job, payload: { prompt: '다른 내용', engine: 'codex' } }, sig, pub)).toBe(false);
  });

  it('clearDeviceKey removes the secret', async () => {
    await getOrCreateDeviceKey();
    await clearDeviceKey();
    expect(store.has(DEVICE_KEY_STORAGE_KEY)).toBe(false);
  });
});

describe('pairing payload parsing', () => {
  it.each([
    ['123456', '123456'],
    [' 123456\n', '123456'],
    ['tarry://pair?code=654321', '654321'],
    ['https://tarry.app/pair?x=1&code=222333', '222333'],
    ['{"code":"010203"}', '010203'],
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
  it('returns the native device token when permitted', async () => {
    const res = await registerForPush();
    expect(res).toEqual({ status: 'granted', token: 'apns-token-123', tokenType: 'ios' });
  });
});

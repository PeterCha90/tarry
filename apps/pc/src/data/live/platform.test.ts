import { describe, expect, it } from 'vitest';
import { createBrowserNative } from '../../native/bridge';
import { createDeviceIdStore, createNativeKeyStore, type KeyValueStorage } from './platform';

describe('native key store', () => {
  it('sees a key that was made after it was first asked', async () => {
    let secret: string | null = null;
    const native = { ...createBrowserNative(), deviceSecretKey: async () => secret, devicePublicKey: async () => 'PK' };
    const map = new Map<string, string>();
    const storage: KeyValueStorage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
    const store = createNativeKeyStore(native, storage, createDeviceIdStore(storage));
    expect(await store.getDeviceKey()).toBeNull();
    secret = 'SK';
    expect(await store.getDeviceKey()).toMatchObject({ secretKey: 'SK' });
  });
});

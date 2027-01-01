// Must stay the first import: @noble/curves needs crypto.getRandomValues in React Native.
import 'react-native-get-random-values';
import * as SecureStore from 'expo-secure-store';
import type { AuthStorage, DeviceKeyRecord, KeyStore } from '@tarry/client';

/** Keychain / Keystore entry holding the JSON device record (never leaves the device). */
export const DEVICE_KEY_STORAGE_KEY = 'tarry.device.key.v2';

const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function isRecord(v: unknown): v is DeviceKeyRecord {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return typeof r.secretKey === 'string' && typeof r.publicKey === 'string' && (r.deviceId === null || typeof r.deviceId === 'string');
}

/**
 * `@tarry/client` KeyStore on top of expo-secure-store. The Ed25519 key pair and the device id live in one
 * keychain item; `@tarry/client` generates the pair when this phone registers itself.
 */
export function createSecureKeyStore(storageKey: string = DEVICE_KEY_STORAGE_KEY): KeyStore {
  let cached: DeviceKeyRecord | null | undefined;
  return {
    async getDeviceKey() {
      if (cached !== undefined) return cached;
      const raw = await SecureStore.getItemAsync(storageKey, OPTIONS);
      let parsed: unknown = null;
      if (raw) {
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = null;
        }
      }
      cached = isRecord(parsed) ? parsed : null;
      return cached;
    },
    async setDeviceKey(record) {
      await SecureStore.setItemAsync(storageKey, JSON.stringify(record), OPTIONS);
      cached = record;
    },
  };
}

/** Forgets this install's device record (not on a plain sign-out: the same account keeps its device). */
export async function clearDeviceKey(storageKey: string = DEVICE_KEY_STORAGE_KEY): Promise<void> {
  await SecureStore.deleteItemAsync(storageKey, OPTIONS);
}

// ---- auth session storage -------------------------------------------------------------------------------------

const CHUNK = 1800; // SecureStore warns above ~2 KB per value; a Supabase session JSON is 3-6 KB.

/**
 * Supabase auth session storage in SecureStore, chunked. Layout: `<key>` holds the chunk count, `<key>.<i>` the
 * pieces.
 */
export function createSecureAuthStorage(): AuthStorage {
  const opts: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
  const safe = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, '_');
  return {
    async getItem(rawKey) {
      const key = safe(rawKey);
      const count = Number(await SecureStore.getItemAsync(key, opts));
      if (!Number.isInteger(count) || count <= 0) return null;
      let out = '';
      for (let i = 0; i < count; i++) {
        const part = await SecureStore.getItemAsync(`${key}.${i}`, opts);
        if (part === null) return null;
        out += part;
      }
      return out;
    },
    async setItem(rawKey, value) {
      const key = safe(rawKey);
      const previous = Number(await SecureStore.getItemAsync(key, opts)) || 0;
      const count = Math.max(1, Math.ceil(value.length / CHUNK));
      for (let i = 0; i < count; i++) await SecureStore.setItemAsync(`${key}.${i}`, value.slice(i * CHUNK, (i + 1) * CHUNK), opts);
      await SecureStore.setItemAsync(key, String(count), opts);
      for (let i = count; i < previous; i++) await SecureStore.deleteItemAsync(`${key}.${i}`, opts);
    },
    async removeItem(rawKey) {
      const key = safe(rawKey);
      const count = Number(await SecureStore.getItemAsync(key, opts)) || 0;
      for (let i = 0; i < count; i++) await SecureStore.deleteItemAsync(`${key}.${i}`, opts);
      await SecureStore.deleteItemAsync(key, opts);
    },
  };
}

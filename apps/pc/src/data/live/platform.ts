/**
 * Platform glue for `@tarry/client`: auth session storage, device key custody (the Rust keychain
 * through `NativeApi`) and the PC-local settings.
 */
import type { AuthStorage, DeviceKeyRecord, KeyStore } from '@tarry/client';
import type { Engine } from '@tarry/shared';
import type { NativeApi } from '../../native/bridge';
import type { EngineOptions } from '../ports';
import { createStore, type MutableStore } from '../store';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** localStorage when it works, otherwise memory (private windows, tests). */
export function safeStorage(): KeyValueStorage {
  try {
    const s = window.localStorage;
    const probe = '__tarry_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    const mem = new Map<string, string>();
    return {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => void mem.set(k, v),
      removeItem: (k) => void mem.delete(k),
    };
  }
}

/** Supabase auth session lives in the webview's localStorage (survives restarts). */
export function createAuthStorage(storage: KeyValueStorage): AuthStorage {
  return {
    getItem: (k) => storage.getItem(k),
    setItem: (k, v) => storage.setItem(k, v),
    removeItem: (k) => storage.removeItem(k),
  };
}

const DEVICE_ID_KEY = 'tarry.pc.deviceId';

export interface DeviceIdStore extends MutableStore<string | null> {}

/**
 * KeyStore over the Rust keychain. The Ed25519 seed stays in the OS keychain; the webview reads it
 * (memory only, cached per session) to sign agent jobs with `signJob` from `@tarry/shared`.
 * The `devices.id` of this install is not secret and is kept in localStorage.
 */
export function createNativeKeyStore(native: NativeApi, storage: KeyValueStorage, deviceId: DeviceIdStore): KeyStore {
  let cached: DeviceKeyRecord | undefined;
  return {
    async getDeviceKey() {
      if (cached && cached.deviceId === deviceId.getSnapshot()) return cached;
      const secretKey = await native.deviceSecretKey();
      // not remembered: registration makes the key after this may already have been asked
      if (!secretKey) return null;
      const publicKey = await native.devicePublicKey();
      cached = { deviceId: deviceId.getSnapshot(), secretKey, publicKey };
      return cached;
    },
    async setDeviceKey(record) {
      const current = await native.deviceSecretKey();
      if (current !== record.secretKey) await native.deviceImportKey(record.secretKey);
      cached = undefined;
      if (record.deviceId) {
        storage.setItem(DEVICE_ID_KEY, record.deviceId);
        deviceId.set(record.deviceId);
      }
    },
  };
}

export function createDeviceIdStore(storage: KeyValueStorage): DeviceIdStore {
  return createStore<string | null>(storage.getItem(DEVICE_ID_KEY));
}

export function persistDeviceId(storage: KeyValueStorage, store: DeviceIdStore, id: string | null): void {
  if (id) storage.setItem(DEVICE_ID_KEY, id);
  else storage.removeItem(DEVICE_ID_KEY);
  store.set(id);
}

// ---- PC-local settings ------------------------------------------------------------------

export interface LocalSettings {
  workspaceFolders: string[];
  autoStartOnLogin: boolean;
  /** Engines may create and edit files inside the working folders. */
  allowWrites: boolean;
  /** Model and thinking level per engine (missing = the engine's default). */
  engineOptions: EngineOptions;
  /** Engines found on this PC (onboarding / Settings > Core). */
  detectedEngines: Engine[];
  /** Engine used when a chat does not name one. */
  defaultEngine: Engine | null;
  /** Notification ids already shown on this PC (so a restart does not repeat them). */
  shownNotificationIds: string[];
  /** Incoming file transfers already saved on this PC. */
  receivedTransferIds: string[];
}

const SETTINGS_KEY = 'tarry.pc.settings';
export const DEFAULT_LOCAL_SETTINGS: LocalSettings = {
  workspaceFolders: [],
  autoStartOnLogin: false,
  allowWrites: true,
  engineOptions: {},
  detectedEngines: [],
  defaultEngine: null,
  shownNotificationIds: [],
  receivedTransferIds: [],
};

export interface SettingsStore extends MutableStore<LocalSettings> {
  patch(p: Partial<LocalSettings>): void;
}

export function createSettingsStore(storage: KeyValueStorage): SettingsStore {
  let initial = DEFAULT_LOCAL_SETTINGS;
  try {
    const raw = storage.getItem(SETTINGS_KEY);
    if (raw) initial = { ...DEFAULT_LOCAL_SETTINGS, ...(JSON.parse(raw) as Partial<LocalSettings>) };
  } catch {
    /* corrupt: start over */
  }
  const store = createStore<LocalSettings>(initial);
  const save = () => {
    try {
      storage.setItem(SETTINGS_KEY, JSON.stringify(store.getSnapshot()));
    } catch {
      /* ignore */
    }
  };
  return Object.assign(store, {
    patch(p: Partial<LocalSettings>) {
      store.set({ ...store.getSnapshot(), ...p });
      save();
    },
  });
}

/**
 * This PC's row in the account's devices: made after sign-in, and watched afterwards so that a PC signed out
 * from another device leaves the account here too.
 */
import { TarryError, type RegisteredDevice, type RegisterThisDeviceInput } from '@tarry/client';
import type { Device } from '@tarry/shared';
import type { DeviceRegistration, Store } from '../ports';
import { createStore } from '../store';
import { persistDeviceId, type DeviceIdStore, type KeyValueStorage } from './platform';

const USER_KEY = 'tarry.pc.userId';
const ONBOARDING_KEY = 'tarry.onboarding.inProgress';

export interface DeviceRegistrationDeps {
  storage: KeyValueStorage;
  deviceId: DeviceIdStore;
  ensureRegistered(input: RegisterThisDeviceInput): Promise<RegisteredDevice>;
  describeThisPc(): Promise<RegisterThisDeviceInput>;
  /** The account's active devices, read from the server. Rejects when it cannot tell. */
  listDevices(): Promise<readonly Device[]>;
  onRegistered(): Promise<void>;
  /** This PC was signed out elsewhere: stop the sidecar and end the local login. */
  onSignedOut(): Promise<void>;
}

export function createDeviceRegistration(deps: DeviceRegistrationDeps) {
  const { storage, deviceId } = deps;
  const state = createStore<DeviceRegistration>('pending');
  let user: string | null = null;
  /** Grows with every account change: answers asked for before it are dropped. */
  let generation = 0;
  let attempted = false;
  let inFlight: Promise<void> | null = null;
  let verifying = false;

  const persist = (id: string | null) => persistDeviceId(storage, deviceId, id);

  async function signedOut(): Promise<void> {
    // forgotten, so that the next sign-in registers anew instead of being signed out again
    persist(null);
    await deps.onSignedOut();
  }

  async function attempt(gen: number): Promise<void> {
    state.set('pending');
    try {
      const input = await deps.describeThisPc();
      if (gen !== generation) return;
      const { device, created } = await deps.ensureRegistered({ ...input, deviceId: deviceId.getSnapshot() });
      if (gen !== generation) return;
      // before the id: whoever reacts to the id must already see the onboarding flag
      if (created) storage.setItem(ONBOARDING_KEY, '1');
      persist(device.id);
      await deps.onRegistered().catch(() => undefined);
      if (gen === generation) state.set('ready');
    } catch (e) {
      if (gen !== generation) return;
      const code = e instanceof TarryError ? e.code : null;
      if (code === 'device_revoked') await signedOut();
      else state.set(code === 'device_limit_reached' ? 'limit' : 'failed');
    }
  }

  function run(): Promise<void> {
    if (!user) return Promise.resolve();
    if (inFlight) return inFlight;
    attempted = true;
    const mine: Promise<void> = attempt(generation).finally(() => {
      if (inFlight === mine) inFlight = null;
    });
    inFlight = mine;
    return mine;
  }

  return {
    state: state as Store<DeviceRegistration>,
    /** Call on every session change, before anything reads the device id. */
    setUser(userId: string | null): void {
      if (userId) {
        const last = storage.getItem(USER_KEY);
        // a different account on this PC: the stored device id belongs to the previous one
        if (last && last !== userId) persist(null);
        storage.setItem(USER_KEY, userId);
      }
      if (userId === user) return;
      user = userId;
      generation++;
      attempted = false;
      inFlight = null;
      state.set('pending');
    },
    /** Once per sign-in. */
    register(): Promise<void> {
      return attempted ? (inFlight ?? Promise.resolve()) : run();
    },
    retry: run,
    /** Signs out here when the server no longer lists the recorded device. */
    async verify(devices: readonly Device[]): Promise<void> {
      const id = deviceId.getSnapshot();
      // until registration is done the stored id may be a dead one that is about to be replaced
      if (state.getSnapshot() !== 'ready' || !user || !id || verifying || devices.some((d) => d.id === id)) return;
      verifying = true;
      const gen = generation;
      try {
        // the cached list may predate the registration: only a fresh read counts
        const fresh = await deps.listDevices();
        if (gen === generation && deviceId.getSnapshot() === id && !fresh.some((d) => d.id === id)) await signedOut();
      } catch {
        /* not knowing is not a sign-out */
      } finally {
        verifying = false;
      }
    },
    /** For a call that removes this device on purpose, so the watch does not see it go. Restores the id on failure. */
    async detached<T>(fn: () => Promise<T>): Promise<T> {
      const id = deviceId.getSnapshot();
      persist(null);
      try {
        return await fn();
      } catch (e) {
        persist(id);
        throw e;
      }
    },
  };
}

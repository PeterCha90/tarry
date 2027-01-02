/**
 * Registers this phone after sign-in and notices when another device has signed it out.
 * The outcome is a state, never a rejection: screens and effects only read it.
 */
import { TarryError, type TarryClient } from '@tarry/client';
import type { Device } from '@tarry/shared';
import { currentDeviceName, currentPlatform } from '@/native/pairing';
import type { DeviceRegistration } from './ports';
import { createStore } from './store';

export interface DeviceRegistrationDeps {
  /** Signed-in account, or null. */
  userId(): string | null;
  devices: Pick<TarryClient['devices'], 'ensureRegistered' | 'getThisDevice'>;
  onRegistered(deviceId: string): Promise<void> | void;
  /** This phone was signed out from elsewhere: end the local session. */
  onSignedOut(): Promise<void>;
  /** Active devices as last read; undefined while unknown. */
  listedDevices(): readonly Device[] | undefined;
  subscribeDevices(listener: () => void): () => void;
}

export function createDeviceRegistration(deps: DeviceRegistrationDeps) {
  const state = createStore<DeviceRegistration>('pending');
  // bumps with the account: answers for an earlier one are dropped
  let generation = 0;
  let inflight: Promise<void> | null = null;
  let unwatch: (() => void) | null = null;

  const reset = () => {
    generation += 1;
    inflight = null;
    unwatch?.();
    unwatch = null;
    state.set('pending');
  };

  const signedOut = async () => {
    reset();
    await deps.onSignedOut().catch(() => undefined);
  };

  const watch = (deviceId: string, mine: number) => {
    let checking = false;
    const check = async () => {
      const list = deps.listedDevices();
      if (checking || !list || list.some((d) => d.id === deviceId && !d.revoked_at)) return;
      checking = true;
      try {
        // the list may predate the registration: only the row itself may end the session
        const row = await deps.devices.getThisDevice();
        if (mine === generation && (!row || row.revoked_at)) await signedOut();
      } catch {
        // could not be read: stay signed in
      } finally {
        checking = false;
      }
    };
    unwatch = deps.subscribeDevices(() => void check());
    void check();
  };

  const register = async (mine: number) => {
    try {
      const { device } = await deps.devices.ensureRegistered({ type: 'mobile', name: currentDeviceName(), platform: currentPlatform() });
      if (mine !== generation) return;
      await deps.onRegistered(device.id);
      if (mine !== generation) return;
      state.set('ready');
      watch(device.id, mine);
    } catch (e) {
      if (mine !== generation) return;
      const code = e instanceof TarryError ? e.code : null;
      if (code === 'device_revoked') return signedOut();
      state.set(code === 'device_limit_reached' ? 'limit' : 'failed');
    }
  };

  return {
    state,
    reset,
    ensure(): Promise<void> {
      if (!deps.userId() || state.getSnapshot() === 'ready') return Promise.resolve();
      if (inflight) return inflight;
      state.set('pending');
      const run: Promise<void> = register(generation).finally(() => {
        if (inflight === run) inflight = null;
      });
      inflight = run;
      return run;
    },
  };
}

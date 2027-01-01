import { TarryError } from '@tarry/client';
import type { Device } from '@tarry/shared';
import { createDeviceRegistration, type DeviceRegistrationDeps } from './deviceRegistration';

const row = (id: string, over: Partial<Device> = {}) => ({ id, user_id: 'u1', revoked_at: null, ...over }) as Device;
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const world = { userId: 'u1' as string | null, list: undefined as Device[] | undefined };
  const listeners = new Set<() => void>();
  const ensureRegistered = jest.fn(async () => ({ device: row('d1'), created: true }));
  const getThisDevice = jest.fn(async (): Promise<Device | null> => row('d1'));
  const onRegistered = jest.fn(async () => undefined);
  const onSignedOut = jest.fn(async () => undefined);
  const deps: DeviceRegistrationDeps = {
    userId: () => world.userId,
    devices: { ensureRegistered, getThisDevice },
    onRegistered,
    onSignedOut,
    listedDevices: () => world.list,
    subscribeDevices: (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
  const registration = createDeviceRegistration(deps);
  const publish = async (list: Device[] | undefined) => {
    world.list = list;
    listeners.forEach((l) => l());
    await flush();
  };
  return { world, registration, ensureRegistered, getThisDevice, onRegistered, onSignedOut, publish, listeners, status: () => registration.state.getSnapshot() };
}

describe('device registration', () => {
  it('registers this phone once and reports pending, then ready', async () => {
    const s = setup();
    expect(s.status()).toBe('pending');
    await Promise.all([s.registration.ensure(), s.registration.ensure()]);
    await s.registration.ensure();
    expect(s.ensureRegistered).toHaveBeenCalledTimes(1);
    expect(s.ensureRegistered).toHaveBeenCalledWith({ type: 'mobile', name: 'Test iPhone', platform: 'ios' });
    expect(s.onRegistered).toHaveBeenCalledWith('d1');
    expect(s.status()).toBe('ready');
  });

  it('does nothing while signed out', async () => {
    const s = setup();
    s.world.userId = null;
    await s.registration.ensure();
    expect(s.ensureRegistered).not.toHaveBeenCalled();
    expect(s.status()).toBe('pending');
  });

  it.each([
    [new TarryError('device_limit_reached'), 'limit'],
    [new TarryError('unknown', 'network'), 'failed'],
    [new Error('offline'), 'failed'],
  ])('never rejects: %s becomes "%s", and a retry registers again', async (error, status) => {
    const s = setup();
    s.ensureRegistered.mockRejectedValueOnce(error);
    await expect(s.registration.ensure()).resolves.toBeUndefined();
    expect(s.status()).toBe(status);
    await s.registration.ensure();
    expect(s.status()).toBe('ready');
    expect(s.ensureRegistered).toHaveBeenCalledTimes(2);
  });

  it('starts over for the next account, and a late answer for the previous one is dropped', async () => {
    const s = setup();
    let finish!: (v: { device: Device; created: boolean }) => void;
    s.ensureRegistered.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    const first = s.registration.ensure();
    s.registration.reset();
    s.world.userId = 'u2';
    finish({ device: row('old'), created: true });
    await first;
    expect(s.onRegistered).not.toHaveBeenCalled();
    expect(s.status()).toBe('pending');
    await s.registration.ensure();
    expect(s.onRegistered).toHaveBeenCalledWith('d1');
  });

  it('signs out locally when the server says this device was revoked', async () => {
    const s = setup();
    s.ensureRegistered.mockRejectedValueOnce(new TarryError('device_revoked'));
    await s.registration.ensure();
    expect(s.onSignedOut).toHaveBeenCalledTimes(1);
    expect(s.status()).toBe('pending');
  });

  it('signs out locally when this device leaves the list and the server confirms it', async () => {
    const s = setup();
    await s.registration.ensure();
    await s.publish([row('d1')]);
    expect(s.onSignedOut).not.toHaveBeenCalled();
    s.getThisDevice.mockResolvedValue(row('d1', { revoked_at: '2027-01-01T00:00:00Z' }));
    await s.publish([row('other')]);
    expect(s.onSignedOut).toHaveBeenCalledTimes(1);
    expect(s.listeners.size).toBe(0);
  });

  it('stays signed in when the list is only old, or cannot be read', async () => {
    const s = setup();
    await s.registration.ensure();
    await s.publish(undefined);
    await s.publish([]); // read before this phone was registered
    s.getThisDevice.mockRejectedValueOnce(new Error('offline'));
    await s.publish([]);
    expect(s.onSignedOut).not.toHaveBeenCalled();
  });
});

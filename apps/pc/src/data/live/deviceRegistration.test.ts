import { describe, expect, it, vi } from 'vitest';
import { TarryError, type RegisteredDevice, type RegisterThisDeviceInput } from '@tarry/client';
import type { Device } from '@tarry/shared';
import { createDeviceRegistration } from './deviceRegistration';
import { createDeviceIdStore, type KeyValueStorage } from './platform';

const FLAG = 'tarry.onboarding.inProgress';
const row = (id: string) => ({ id }) as Device;

function setup(stored: Record<string, string> = {}) {
  const map = new Map(Object.entries(stored));
  const storage: KeyValueStorage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
  const deviceId = createDeviceIdStore(storage);
  const ensureRegistered = vi.fn(async (input: RegisterThisDeviceInput): Promise<RegisteredDevice> => ({ device: row(input.deviceId ?? 'new-id'), created: !input.deviceId }));
  const listDevices = vi.fn(async (): Promise<Device[]> => []);
  const onSignedOut = vi.fn(async () => undefined);
  const onRegistered = vi.fn(async () => undefined);
  const reg = createDeviceRegistration({
    storage,
    deviceId,
    ensureRegistered,
    describeThisPc: async () => ({ type: 'pc', name: '내 PC', platform: 'macos', publicKey: 'PK' }),
    listDevices,
    onRegistered,
    onSignedOut,
  });
  return { reg, map, deviceId, ensureRegistered, listDevices, onSignedOut, onRegistered };
}

describe('device registration', () => {
  it('registers once after sign-in and records the id', async () => {
    const s = setup();
    s.reg.setUser('u1');
    expect(s.reg.state.getSnapshot()).toBe('pending');
    await Promise.all([s.reg.register(), s.reg.register()]);
    await s.reg.register();
    expect(s.ensureRegistered).toHaveBeenCalledTimes(1);
    expect(s.ensureRegistered).toHaveBeenCalledWith({ type: 'pc', name: '내 PC', platform: 'macos', publicKey: 'PK', deviceId: null });
    expect(s.deviceId.getSnapshot()).toBe('new-id');
    expect(s.map.get('tarry.pc.deviceId')).toBe('new-id');
    expect(s.reg.state.getSnapshot()).toBe('ready');
    expect(s.onRegistered).toHaveBeenCalledTimes(1);
  });

  it('marks onboarding only for a new row', async () => {
    const fresh = setup();
    fresh.reg.setUser('u1');
    await fresh.reg.register();
    expect(fresh.map.get(FLAG)).toBe('1');

    const known = setup({ 'tarry.pc.deviceId': 'old', 'tarry.pc.userId': 'u1' });
    known.reg.setUser('u1');
    await known.reg.register();
    expect(known.map.has(FLAG)).toBe(false);
  });

  it('does not hand the previous account’s id to the next one', async () => {
    const s = setup({ 'tarry.pc.deviceId': 'u1-device', 'tarry.pc.userId': 'u1' });
    s.reg.setUser('u2');
    await s.reg.register();
    expect(s.ensureRegistered).toHaveBeenCalledWith(expect.objectContaining({ deviceId: null }));
  });

  it('drops an answer that arrives after the account changed', async () => {
    const s = setup();
    let answer!: (r: RegisteredDevice) => void;
    s.ensureRegistered.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    s.reg.setUser('u1');
    const pending = s.reg.register();
    await vi.waitFor(() => expect(s.ensureRegistered).toHaveBeenCalled());
    s.reg.setUser(null);
    answer({ device: row('late'), created: true });
    await pending;
    expect(s.deviceId.getSnapshot()).toBeNull();
    expect(s.reg.state.getSnapshot()).toBe('pending');
  });

  it.each([
    [new TarryError('device_limit_reached'), 'limit'],
    [new Error('network'), 'failed'],
  ])('reports %s and registers again on retry', async (error, state) => {
    const s = setup();
    s.ensureRegistered.mockRejectedValueOnce(error);
    s.reg.setUser('u1');
    await s.reg.register();
    expect(s.reg.state.getSnapshot()).toBe(state);
    expect(s.onSignedOut).not.toHaveBeenCalled();
    await s.reg.retry();
    expect(s.ensureRegistered).toHaveBeenCalledTimes(2);
    expect(s.reg.state.getSnapshot()).toBe('ready');
  });

  it('signs out here when the server says this device was signed out', async () => {
    const s = setup({ 'tarry.pc.deviceId': 'gone', 'tarry.pc.userId': 'u1' });
    s.ensureRegistered.mockRejectedValueOnce(new TarryError('device_revoked'));
    s.reg.setUser('u1');
    await s.reg.register();
    expect(s.onSignedOut).toHaveBeenCalledTimes(1);
    expect(s.deviceId.getSnapshot()).toBeNull();
  });

  it('does not judge a stale stored id while registration is still running', async () => {
    // signed out from a phone while the app was closed, then signed in again: the old id is stored until the answer
    const s = setup({ 'tarry.pc.deviceId': 'revoked', 'tarry.pc.userId': 'u1' });
    let answer!: (r: RegisteredDevice) => void;
    s.ensureRegistered.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    s.reg.setUser('u1');
    const pending = s.reg.register();
    await vi.waitFor(() => expect(s.ensureRegistered).toHaveBeenCalled());
    await s.reg.verify([row('new-row')]);
    expect(s.onSignedOut).not.toHaveBeenCalled();
    answer({ device: row('new-row'), created: true });
    await pending;
    expect(s.deviceId.getSnapshot()).toBe('new-row');
    expect(s.reg.state.getSnapshot()).toBe('ready');
  });

  describe('a recorded id the list lacks after registration failed', () => {
    const failed = async (error: Error = new Error('network')) => {
      const s = setup({ 'tarry.pc.deviceId': 'mine', 'tarry.pc.userId': 'u1' });
      s.ensureRegistered.mockRejectedValueOnce(error);
      s.reg.setUser('u1');
      await s.reg.register();
      return s;
    };

    it.each([new Error('network'), new TarryError('device_limit_reached')])('registers again and signs out when the server says so (after %s)', async (error) => {
      const s = await failed(error);
      s.ensureRegistered.mockRejectedValueOnce(new TarryError('device_revoked'));
      await s.reg.verify([row('other')]);
      expect(s.ensureRegistered).toHaveBeenCalledTimes(2);
      expect(s.onSignedOut).toHaveBeenCalledTimes(1);
      expect(s.deviceId.getSnapshot()).toBeNull();
    });

    it('does not sign out or register when the fresh read cannot be made', async () => {
      const s = await failed();
      s.listDevices.mockRejectedValue(new Error('offline'));
      await s.reg.verify([]);
      expect(s.ensureRegistered).toHaveBeenCalledTimes(1);
      expect(s.onSignedOut).not.toHaveBeenCalled();
      expect(s.deviceId.getSnapshot()).toBe('mine');
    });

    it('asks the server once per list, however often the failure is reported back', async () => {
      const s = await failed();
      s.ensureRegistered.mockRejectedValue(new TarryError('device_limit_reached'));
      const list = [row('other')];
      // as the app does: every change of the registration state looks at the same cached list again
      s.reg.state.subscribe(() => void s.reg.verify(list));
      await s.reg.verify(list);
      await new Promise((r) => setTimeout(r, 20));
      expect(s.ensureRegistered).toHaveBeenCalledTimes(2);
      expect(s.reg.state.getSnapshot()).toBe('limit');
      // a list that changed is worth asking about again
      await s.reg.verify([row('another')]);
      expect(s.ensureRegistered).toHaveBeenCalledTimes(3);
    });
  });

  describe('a device list without the recorded id', () => {
    const stored = { 'tarry.pc.deviceId': 'mine', 'tarry.pc.userId': 'u1' };

    it('signs out once a fresh read agrees', async () => {
      const s = setup(stored);
      s.reg.setUser('u1');
      await s.reg.register();
      await s.reg.verify([row('other')]);
      expect(s.onSignedOut).toHaveBeenCalledTimes(1);
      expect(s.deviceId.getSnapshot()).toBeNull();
    });

    it('stays signed in when the list was only stale', async () => {
      const s = setup(stored);
      s.listDevices.mockResolvedValue([row('mine')]);
      s.reg.setUser('u1');
      await s.reg.register();
      await s.reg.verify([row('other')]);
      expect(s.onSignedOut).not.toHaveBeenCalled();
    });

    it('stays signed in when the list cannot be read', async () => {
      const s = setup(stored);
      s.listDevices.mockRejectedValue(new Error('offline'));
      s.reg.setUser('u1');
      await s.reg.register();
      await s.reg.verify([]);
      expect(s.onSignedOut).not.toHaveBeenCalled();
      expect(s.deviceId.getSnapshot()).toBe('mine');
    });

    it('is not read again when the id is listed', async () => {
      const s = setup(stored);
      s.reg.setUser('u1');
      await s.reg.register();
      await s.reg.verify([row('mine')]);
      expect(s.listDevices).not.toHaveBeenCalled();
    });
  });

  it('does not watch the id while this PC removes itself, and restores it on failure', async () => {
    const s = setup({ 'tarry.pc.deviceId': 'mine', 'tarry.pc.userId': 'u1' });
    s.reg.setUser('u1');
    await s.reg.register();
    await expect(
      s.reg.detached(async () => {
        await s.reg.verify([]);
        throw new Error('offline');
      }),
    ).rejects.toThrow('offline');
    expect(s.onSignedOut).not.toHaveBeenCalled();
    expect(s.deviceId.getSnapshot()).toBe('mine');
    await s.reg.detached(async () => undefined);
    expect(s.deviceId.getSnapshot()).toBeNull();
  });
});

import { newPet, type PetRecord } from '@tarry/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TarryError, describeError } from '../../src/errors.js';
import type { PetApi } from '../../src/pet.js';
import { createPetKeeper, petVaultKey, type PetVault } from '../../src/petKeeper.js';

const day = new Date('2027-01-10T12:00:00');
const now = () => day;
const record: PetRecord = newPet('dog-03', day);

const mapVault = () => {
  const map = new Map<string, string>();
  const vault: PetVault = {
    read: async (k) => map.get(k) ?? null,
    write: async (k, v) => void map.set(k, v),
    remove: async (k) => void map.delete(k),
  };
  return { map, vault };
};
// every call fails until a test says otherwise: that is what being offline looks like
const fakeServer = () => ({
  get: vi.fn<PetApi['get']>().mockRejectedValue(new Error('network')),
  care: vi.fn<PetApi['care']>().mockRejectedValue(new Error('network')),
  share: vi.fn<PetApi['share']>().mockRejectedValue(new Error('network')),
});
const unshared = (over: Partial<PetRecord> = {}) =>
  JSON.stringify({ v: 1, record: { ...record, careDays: 5, lastCareDay: '2027-01-09', ...over }, shared: false });

let map: Map<string, string>;
let vault: PetVault;
let server: ReturnType<typeof fakeServer>;
const stored = (user = 'a') => JSON.parse(map.get(petVaultKey(user))!) as { v: number; record: PetRecord; shared: boolean };

beforeEach(() => {
  ({ map, vault } = mapVault());
  server = fakeServer();
});

describe('pet keeper, on the device', () => {
  it('keys the vault by user', () => {
    expect(petVaultKey('a')).toBe('tarry.pet.record.a');
  });

  it('without a server it keeps the record on the device, per user', async () => {
    const k = createPetKeeper({ vault, server: null, now });
    await k.care('a', 'feed');
    expect((await k.load('a')).record.fullness).toBe(100);
    expect((await k.load('b')).record.fullness).toBe(60);
    expect(stored()).toMatchObject({ v: 1, shared: false });
    expect((await k.load('a')).online).toBe(true);
  });

  it('the first meeting is kept: a later load does not start another puppy', async () => {
    let at = day;
    const k = createPetKeeper({ vault, server: null, now: () => at });
    const first = (await k.load('a')).record;
    at = new Date('2027-01-12T12:00:00');
    expect((await k.load('a')).record).toEqual(first);
  });

  it('two quick taps are one meal', async () => {
    const k = createPetKeeper({ vault, server: null, now });
    await Promise.all([k.care('a', 'treat'), k.care('a', 'treat')]);
    expect((await k.load('a')).record.treats).toBe(1);
  });

  it('a damaged record starts over and does not throw', async () => {
    vault.write(petVaultKey('a'), '{oops');
    expect((await createPetKeeper({ vault, server: null, now }).load('a')).record.careDays).toBe(0);
    vault.write(petVaultKey('b'), JSON.stringify({ v: 1, record: { careDays: 9 }, shared: false }));
    expect((await createPetKeeper({ vault, server: null, now }).load('b')).record.careDays).toBe(0);
  });

  it('a vault that cannot be read is an error, not a new puppy over the old one', async () => {
    const write = vi.fn(async () => {});
    const k = createPetKeeper({ vault: { ...vault, write, read: async () => Promise.reject(new Error('locked')) }, server: null, now });
    await expect(k.load('a')).rejects.toThrow('locked');
    expect(write).not.toHaveBeenCalled();
  });

  it('a failed call does not hold up the next one', async () => {
    const write = vi.fn(vault.write).mockRejectedValueOnce(new Error('full'));
    const k = createPetKeeper({ vault: { ...vault, write }, server: null, now });
    const first = k.care('a', 'feed');
    const second = k.care('a', 'feed');
    await expect(first).rejects.toThrow('full');
    expect((await second).record.fullness).toBe(100);
  });

  it('forget drops the record of that user only, after the care in front of it', async () => {
    const k = createPetKeeper({ vault, server: null, now });
    await k.load('b');
    await Promise.all([k.care('a', 'feed'), k.forget('a')]);
    expect(map.has(petVaultKey('a'))).toBe(false);
    expect(map.has(petVaultKey('b'))).toBe(true);
  });
});

describe('pet keeper, with a server', () => {
  it('shares what was on the device once, before it reads the server', async () => {
    vault.write(petVaultKey('a'), unshared());
    server.share.mockResolvedValue({ ...record, careDays: 5 });
    const k = createPetKeeper({ vault, server, now });
    expect((await k.load('a')).record.careDays).toBe(5);
    await k.load('a');
    expect(server.share).toHaveBeenCalledTimes(1);
  });

  it('a failed share is tried again next time and the days are kept', async () => {
    vault.write(petVaultKey('a'), unshared());
    const k = createPetKeeper({ vault, server, now });
    expect(await k.load('a')).toMatchObject({ online: false, record: { careDays: 5 } });
    expect(server.get).not.toHaveBeenCalled();
    expect(stored().shared).toBe(false);
    await k.load('a');
    expect(server.share).toHaveBeenCalledTimes(2);
  });

  it('counts nothing on the server until the device record is there', async () => {
    vault.write(petVaultKey('a'), unshared());
    server.care.mockResolvedValue(record);
    const k = createPetKeeper({ vault, server, now });
    await expect(k.care('a', 'feed')).rejects.toMatchObject({ code: 'pet_offline' });
    expect(server.care).not.toHaveBeenCalled();
    expect(stored().record.careDays).toBe(5);

    server.share.mockResolvedValue({ ...record, careDays: 5 });
    server.care.mockResolvedValue({ ...record, careDays: 6 });
    expect(await k.care('a', 'feed')).toMatchObject({ online: true, record: { careDays: 6 } });
    expect(server.share.mock.invocationCallOrder.at(-1)!).toBeLessThan(server.care.mock.invocationCallOrder[0]!);
  });

  it('care goes to the server with the day of the device, and the answer is kept', async () => {
    server.care.mockResolvedValue({ ...record, fullness: 100 });
    const k = createPetKeeper({ vault, server, now });
    expect(await k.care('a', 'feed')).toEqual({ record: { ...record, fullness: 100 }, online: true });
    expect(server.care).toHaveBeenCalledWith('dog-03', 'feed', '2027-01-10');
    expect(stored()).toEqual({ v: 1, record: { ...record, fullness: 100 }, shared: true });
    expect(server.share).not.toHaveBeenCalled();
  });

  it('offline it shows the last record and counts nothing', async () => {
    server.get.mockRejectedValue(new Error('network'));
    const k = createPetKeeper({ vault, server, now });
    expect(await k.load('a')).toMatchObject({ online: false });
    await expect(k.care('a', 'feed')).rejects.toMatchObject({ code: 'pet_offline' });
    expect(map.size).toBe(0);

    server.get.mockResolvedValueOnce({ ...record, careDays: 7 });
    await k.load('a');
    expect(await k.load('a')).toMatchObject({ online: false, record: { careDays: 7 } });
  });

  it('a server with no row gives a new puppy', async () => {
    server.get.mockResolvedValue(null);
    expect(await createPetKeeper({ vault, server, now }).load('a')).toEqual({ record, online: true });
  });

  it('a refusal that is not about the connection keeps its code', async () => {
    server.care.mockRejectedValue(new TarryError('invalid_day'));
    await expect(createPetKeeper({ vault, server, now }).care('a', 'feed')).rejects.toMatchObject({ code: 'invalid_day' });
    server.care.mockRejectedValue(new TarryError('unknown', 'Failed to fetch'));
    const err = await createPetKeeper({ vault, server, now }).care('a', 'feed').catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'pet_offline' });
    expect(describeError(err, 'en')).toContain('connect');
  });

  it('a cache that cannot be written does not undo what the server counted', async () => {
    server.care.mockResolvedValue(record);
    const k = createPetKeeper({ vault: { ...vault, write: async () => Promise.reject(new Error('full')) }, server, now });
    expect(await k.care('a', 'play')).toEqual({ record, online: true });
  });

  it('care on the device after sharing is shared again when the server returns', async () => {
    server.get.mockResolvedValue(record);
    await createPetKeeper({ vault, server, now }).load('a');
    expect(stored().shared).toBe(true);
    await createPetKeeper({ vault, server: null, now }).care('a', 'feed');
    expect(stored().shared).toBe(false);
  });
});

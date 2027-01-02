import { ALL_FLAGS, SHIPPED_FLAGS, type PetRecord } from '@tarry/shared';
import { describe, expect, it } from 'vitest';
import { createTarryClient } from '../../src/client.js';
import { TarryError, describeError } from '../../src/errors.js';
import { createPetApi } from '../../src/pet.js';
import { createClientPetKeeper, createPetKeeper, type PetVault } from '../../src/petKeeper.js';
import { invalidationKeysFor, qk } from '../../src/react/keys.js';
import { WATCHED_TABLES, watchedTables } from '../../src/realtime.js';
import { fakeSupabase, makeCtx, memoryKeyStore, op } from '../helpers/fake-supabase.js';

const ROW = {
  user_id: 'user-1',
  preset_id: 'dog-03',
  born_on: '2027-01-01',
  care_days: 2,
  last_care_day: '2027-01-02',
  fed_on: '2027-01-02',
  played_on: null,
  fullness: 99.5,
  mood: 40,
  state_at: '2027-01-02T03:00:00.000Z',
  treats: 2,
  treats_on: '2027-01-02',
  updated_at: '2027-01-02T03:00:00.000Z',
};
const RECORD: PetRecord = {
  presetId: 'dog-03',
  bornOn: '2027-01-01',
  careDays: 2,
  lastCareDay: '2027-01-02',
  fedOn: '2027-01-02',
  playedOn: null,
  fullness: 99.5,
  mood: 40,
  stateAt: '2027-01-02T03:00:00.000Z',
  treats: 2,
  treatsOn: '2027-01-02',
};

describe('pet api', () => {
  it('care calls pet_care with the dog, the act and the day, and maps the row', async () => {
    const fake = fakeSupabase(() => ({ data: ROW }));
    expect(await createPetApi(makeCtx(fake)).care('dog-03', 'feed', '2027-01-02')).toEqual(RECORD);
    expect(fake.calls[0]).toMatchObject({ kind: 'rpc', name: 'pet_care' });
    expect(op(fake.calls[0]!, 'args')).toEqual([{ p_preset_id: 'dog-03', p_action: 'feed', p_local_day: '2027-01-02' }]);
  });

  it('get reads the row of that dog, or null when there is none', async () => {
    const fake = fakeSupabase((c) => (op(c, 'eq')?.[1] === 'dog-03' ? { data: ROW } : undefined));
    const api = createPetApi(makeCtx(fake));
    expect(await api.get('dog-03')).toEqual(RECORD);
    expect(await api.get('dog-04')).toBeNull();
    expect(fake.calls[0]).toMatchObject({ kind: 'from', name: 'pets' });
    expect(op(fake.calls[0]!, 'eq')).toEqual(['preset_id', 'dog-03']);
  });

  it('share sends the record to pet_import, days that never happened as null', async () => {
    const fake = fakeSupabase(() => ({ data: ROW }));
    expect(await createPetApi(makeCtx(fake)).share(RECORD)).toEqual(RECORD);
    expect(fake.calls[0]).toMatchObject({ kind: 'rpc', name: 'pet_import' });
    expect(op(fake.calls[0]!, 'args')).toEqual([
      { p_preset_id: 'dog-03', p_born_on: '2027-01-01', p_care_days: 2, p_last_care_day: '2027-01-02', p_fed_on: '2027-01-02', p_played_on: null },
    ]);
  });

  it('a refused day is told apart from other failures', async () => {
    const api = createPetApi(makeCtx(fakeSupabase(() => ({ error: { message: 'invalid_day' } }))));
    const err = await api.care('dog-03', 'feed', '2000-01-01').catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'TarryError', code: 'invalid_day' });
    expect(describeError(err, 'en')).toContain('date');
  });

  it('the other pet failures have words of their own, in both languages', () => {
    for (const code of ['pet_wrong_user', 'pet_sync_off'] as const) {
      for (const lang of ['ko', 'en'] as const) {
        expect(describeError(new TarryError(code), lang)).not.toBe(describeError(new TarryError('unknown'), lang));
      }
    }
  });

  it('invalidates the pet cache group', () => {
    expect(invalidationKeysFor('pets')).toEqual([qk.pet]);
  });
});

describe('the pet table and the release flags', () => {
  it('does not listen to a table production may not have', () => {
    expect(watchedTables(SHIPPED_FLAGS)).toEqual(WATCHED_TABLES);
    expect(watchedTables({ petSync: true, gems: false, paidGems: false })).toEqual([...WATCHED_TABLES, 'pets']);
  });

  const listened = async (flags?: typeof ALL_FLAGS) => {
    const fake = fakeSupabase();
    const client = createTarryClient({
      supabaseUrl: 'http://127.0.0.1:54321',
      anonKey: 'anon',
      storage: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
      keyStore: memoryKeyStore(),
      relayUrl: '',
      supabase: fake.client,
      ...(flags ? { flags } : {}),
    });
    await client.realtime.start();
    const tables = new Set(fake.channels.flatMap((c) => c.handlers.map((h) => h.filter.table)));
    await client.dispose();
    return { flags: client.flags, tables };
  };

  it('a client takes the shipped flags unless told otherwise, and listens accordingly', async () => {
    const shipped = await listened();
    expect(shipped.flags).toEqual(SHIPPED_FLAGS);
    expect(shipped.tables.has('messages')).toBe(true);
    expect(shipped.tables.has('pets')).toBe(false);
    const all = await listened(ALL_FLAGS);
    expect(all.flags).toEqual(ALL_FLAGS);
    expect(all.tables.has('pets')).toBe(true);
  });
});

describe('a client and its puppy', () => {
  const setup = (flags?: typeof ALL_FLAGS) => {
    const fake = fakeSupabase(() => ({ data: ROW }));
    const client = createTarryClient({
      supabaseUrl: 'http://127.0.0.1:54321',
      anonKey: 'anon',
      storage: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
      keyStore: memoryKeyStore(),
      relayUrl: '',
      supabase: fake.client,
      ...(flags ? { flags } : {}),
    });
    const map = new Map<string, string>();
    const vault: PetVault = {
      read: async (k) => map.get(k) ?? null,
      write: async (k, v) => void map.set(k, v),
      remove: async (k) => void map.delete(k),
    };
    const signIn = (id: string | null) =>
      fake.auth.getSession!.mockResolvedValue({ data: { session: id ? { user: { id }, access_token: 'tok' } : null }, error: null });
    return { fake, client, map, vault, signIn };
  };
  const petCalls = (fake: ReturnType<typeof setup>['fake']) => fake.calls.filter((c) => c.name.startsWith('pet'));

  it('with petSync off client.pet calls nothing', async () => {
    const { fake, client } = setup();
    await expect(client.pet.get('dog-03')).rejects.toMatchObject({ code: 'pet_sync_off' });
    await expect(client.pet.care('dog-03', 'feed', '2027-01-02')).rejects.toMatchObject({ code: 'pet_sync_off' });
    await expect(client.pet.share(RECORD)).rejects.toMatchObject({ code: 'pet_sync_off' });
    expect(fake.calls).toHaveLength(0);
    await client.dispose();
  });

  it('createClientPetKeeper keeps the record on the device while petSync is off', async () => {
    const { fake, client, map, vault } = setup();
    const k = createClientPetKeeper(client, vault);
    expect((await k.care('user-1', 'feed')).record.fullness).toBe(100);
    expect(map.size).toBe(1);
    expect(petCalls(fake)).toHaveLength(0);
    await client.dispose();
  });

  it('createClientPetKeeper uses the server with petSync on, for the signed-in user only', async () => {
    const { fake, client, map, vault, signIn } = setup(ALL_FLAGS);
    const k = createClientPetKeeper(client, vault);
    expect(await k.care('user-1', 'feed')).toEqual({ record: RECORD, online: true });
    expect(petCalls(fake)).toHaveLength(1);
    signIn('user-2');
    await expect(k.care('user-1', 'feed')).rejects.toMatchObject({ code: 'pet_wrong_user' });
    signIn(null);
    await expect(k.load('user-1')).rejects.toMatchObject({ code: 'pet_wrong_user' });
    expect(petCalls(fake)).toHaveLength(1);
    expect(map.size).toBe(1);
    await client.dispose();
  });

  it('a keeper built by hand from client.pet checks the session too', async () => {
    const { fake, client, map, vault, signIn } = setup(ALL_FLAGS);
    signIn('user-2');
    const k = createPetKeeper({ vault, server: client.flags.petSync ? client.pet : null });
    await expect(k.care('user-1', 'feed')).rejects.toMatchObject({ code: 'pet_wrong_user' });
    expect(petCalls(fake)).toHaveLength(0);
    expect(map.size).toBe(0);
    await client.dispose();
  });
});

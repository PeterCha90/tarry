import { ALL_FLAGS, SHIPPED_FLAGS, type PetRecord } from '@tarry/shared';
import { describe, expect, it } from 'vitest';
import { createTarryClient } from '../../src/client.js';
import { describeError } from '../../src/errors.js';
import { createPetApi } from '../../src/pet.js';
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

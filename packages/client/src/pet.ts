import type { Database, PetAction, PetRecord } from '@tarry/shared';
import { unwrap, unwrapMaybe } from './errors.js';
import { petSessions, signedInUser } from './petSession.js';
import type { ClientContext } from './types.js';

/**
 * The puppy's record on the server (`public.pets`). Apps only read that table: every change goes through its two
 * functions. Call it only with the `petSync` flag on, since the server may not have the table yet; screens go
 * through `createPetKeeper`.
 */
export interface PetApi {
  get(presetId: string): Promise<PetRecord | null>;
  /** One act of care on the day `localDay` of the device's calendar. Fails with `invalid_day` for a wrong date. */
  care(presetId: string, action: PetAction, localDay: string): Promise<PetRecord>;
  /** Sends up a record that only this device had (`pet_import`). The greater of both is kept, so it may be repeated. */
  share(record: PetRecord): Promise<PetRecord>;
}

type PetRow = Database['public']['Tables']['pets']['Row'];
type ImportArgs = Database['public']['Functions']['pet_import']['Args'];

const toRecord = (r: PetRow): PetRecord => ({
  presetId: r.preset_id,
  bornOn: r.born_on,
  careDays: r.care_days,
  lastCareDay: r.last_care_day,
  fedOn: r.fed_on,
  playedOn: r.played_on,
  fullness: r.fullness,
  mood: r.mood,
  stateAt: r.state_at,
  treats: r.treats,
  treatsOn: r.treats_on,
});

export function createPetApi(ctx: ClientContext): PetApi {
  const { supabase } = ctx;

  const api: PetApi = {
    async get(presetId) {
      // RLS leaves only the signed-in user's rows
      const res = await supabase.from('pets').select('*').eq('preset_id', presetId).maybeSingle();
      const row = unwrapMaybe(res) as unknown as PetRow | null;
      return row ? toRecord(row) : null;
    },

    async care(presetId, action, localDay) {
      const res = await supabase.rpc('pet_care', { p_preset_id: presetId, p_action: action, p_local_day: localDay });
      return toRecord(unwrap(res) as unknown as PetRow);
    },

    async share(record) {
      const res = await supabase.rpc('pet_import', {
        p_preset_id: record.presetId,
        p_born_on: record.bornOn,
        p_care_days: record.careDays,
        p_last_care_day: record.lastCareDay,
        p_fed_on: record.fedOn,
        p_played_on: record.playedOn,
        // the function takes null days, which the generated types cannot say
      } as ImportArgs);
      return toRecord(unwrap(res) as unknown as PetRow);
    },
  };
  petSessions.set(api, () => signedInUser(ctx));
  return api;
}

import { PET_PRESET_ID, applyCare, localDay, newPet, type PetAction, type PetRecord } from '@tarry/shared';
import type { TarryClient } from './client.js';
import { TarryError, toTarryError } from './errors.js';
import type { PetApi } from './pet.js';
import { petSessions, signedInUser, type SessionUserId } from './petSession.js';

/** Where a device keeps its copy of the record (localStorage, AsyncStorage...). */
export interface PetVault {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** `online` is true when a care can be counted now. Always true while the record is only on the device. */
export interface PetSnapshot {
  record: PetRecord;
  online: boolean;
}

export interface PetKeeper {
  /** With a server, rejects with `pet_wrong_user` when `userId` is not the one signed in; so does `care`. */
  load(userId: string): Promise<PetSnapshot>;
  /** Rejects with `TarryError` code `pet_offline` when the server cannot be reached: nothing is counted then. */
  care(userId: string, action: PetAction): Promise<PetSnapshot>;
  forget(userId: string): Promise<void>;
}

export const petVaultKey = (userId: string): string => `tarry.pet.record.${userId}`;

/** What the vault holds. `shared` is false while the record has something the server was never told. */
interface Kept {
  v: 1;
  record: PetRecord;
  shared: boolean;
}

/** A server call that takes longer counts as offline, so that it does not hold up the calls behind it. */
const SERVER_TIMEOUT_MS = 10_000;

async function within<T>(work: T | Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TarryError('pet_offline', 'the server did not answer in time')), SERVER_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

const isText = (v: unknown): boolean => typeof v === 'string';
const isDate = (v: unknown): boolean => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isDay = (v: unknown): boolean => v === null || isDate(v);
const isNumber = (v: unknown): boolean => Number.isFinite(v);
const FIELDS: Record<keyof PetRecord, (v: unknown) => boolean> = {
  presetId: isText,
  bornOn: isDate,
  careDays: isNumber,
  lastCareDay: isDay,
  fedOn: isDay,
  playedOn: isDay,
  fullness: isNumber,
  mood: isNumber,
  stateAt: (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v)),
  treats: isNumber,
  treatsOn: isDay,
};

/** The kept record, or null when there is none or it is damaged. */
function parse(value: string | null): Kept | null {
  if (value === null) return null;
  try {
    const kept = JSON.parse(value) as Partial<Kept> | null;
    const record = kept?.record as unknown as Record<string, unknown> | undefined;
    if (kept?.v !== 1 || typeof kept.shared !== 'boolean' || !record) return null;
    return Object.entries(FIELDS).every(([field, ok]) => ok(record[field])) ? (kept as Kept) : null;
  } catch {
    return null;
  }
}

/**
 * Keeps the puppy's record. `server: null` (the `petSync` flag off): on the device only, counted by the shared care
 * rules. With a server: the server counts, the device keeps the last answer to show when offline, and a record the
 * device had on its own is shared first.
 */
export function createPetKeeper(deps: {
  vault: PetVault;
  server: PetApi | null;
  presetId?: string;
  now?: () => Date;
  /** Who is signed in. The server acts for that account, whatever `userId` says. A `PetApi` of a client brings its own. */
  sessionUserId?: SessionUserId;
}): PetKeeper {
  const { vault, server } = deps;
  const presetId = deps.presetId ?? PET_PRESET_ID;
  const now = deps.now ?? (() => new Date());
  const session = deps.sessionUserId ?? (server ? petSessions.get(server) : undefined);

  // Calls for one user run one after another, so that two quick taps do not both start from the same record
  const turns = new Map<string, Promise<unknown>>();
  function inTurn<T>(userId: string, task: () => Promise<T>): Promise<T> {
    const run = (turns.get(userId) ?? Promise.resolve()).then(task);
    turns.set(userId, run.catch(() => undefined));
    return run;
  }

  // A read that fails rejects: taking it for "no record" would write a new puppy over the old one
  const read = async (userId: string) => parse(await vault.read(petVaultKey(userId)));
  const write = (userId: string, record: PetRecord, shared: boolean) =>
    vault.write(petVaultKey(userId), JSON.stringify({ v: 1, record, shared } satisfies Kept));

  // Checked around every server call: after a switch of account, one user's days must reach neither the other's
  // account on the server nor the other's key here
  async function sameUser(userId: string): Promise<void> {
    if (session && (await within(session())) !== userId) throw new TarryError('pet_wrong_user');
  }
  async function ask<T>(userId: string, call: () => Promise<T>): Promise<T> {
    await sameUser(userId);
    return within(call());
  }

  /** Keeps the server's answer. Only a copy, so a failure to write it is not a failure of the call. */
  async function cache(userId: string, record: PetRecord): Promise<PetSnapshot> {
    await sameUser(userId);
    await write(userId, record, true).catch(() => undefined);
    return { record, online: true };
  }

  async function load(userId: string): Promise<PetSnapshot> {
    const kept = await read(userId);
    if (!server) {
      if (kept) return { record: kept.record, online: true };
      const record = newPet(presetId, now());
      await write(userId, record, false);
      return { record, online: true };
    }
    try {
      if (kept && !kept.shared) return await cache(userId, await ask(userId, () => server.share(kept.record)));
      const record = await ask(userId, () => server.get(presetId));
      // no row yet: the first care makes it
      return await cache(userId, record ?? newPet(presetId, now()));
    } catch (e) {
      if (e instanceof TarryError && e.code === 'pet_wrong_user') throw e;
      return { record: kept?.record ?? newPet(presetId, now()), online: false };
    }
  }

  async function care(userId: string, action: PetAction): Promise<PetSnapshot> {
    const kept = await read(userId);
    const at = now();
    if (!server) {
      const before = kept?.record ?? newPet(presetId, at);
      const record = applyCare(before, action, at);
      if (!kept || record !== before) await write(userId, record, false);
      return { record, online: true };
    }
    try {
      // the server's answer replaces the device's record, so that record has to be there first
      if (kept && !kept.shared) await cache(userId, await ask(userId, () => server.share(kept.record)));
      return await cache(userId, await ask(userId, () => server.care(presetId, action, localDay(at))));
    } catch (e) {
      const err = toTarryError(e);
      throw err.code === 'unknown' ? new TarryError('pet_offline', err.message, e) : err;
    }
  }

  return {
    load: (userId) => inTurn(userId, () => load(userId)),
    care: (userId, action) => inTurn(userId, () => care(userId, action)),
    forget: (userId) => inTurn(userId, () => vault.remove(petVaultKey(userId))),
  };
}

/**
 * The keeper of an app: on the server only when the client's `petSync` flag is on, and only for the account that is
 * signed in.
 */
export function createClientPetKeeper(client: Pick<TarryClient, 'flags' | 'pet' | 'ctx'>, vault: PetVault): PetKeeper {
  return createPetKeeper({
    vault,
    server: client.flags.petSync ? client.pet : null,
    sessionUserId: () => signedInUser(client.ctx),
  });
}

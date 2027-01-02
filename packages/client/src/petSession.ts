import { TarryError } from './errors.js';
import type { PetApi } from './pet.js';
import type { ClientContext } from './types.js';

/** Who is signed in now: null for nobody. Rejects when that cannot be told (an expired session with no connection). */
export type SessionUserId = () => string | null | Promise<string | null>;

export const signedInUser = (ctx: ClientContext): Promise<string | null> =>
  ctx.userId().catch((e: unknown) => {
    if (e instanceof TarryError && e.code === 'not_authenticated') return null;
    throw e;
  });

/** The session behind each `PetApi`, so that a keeper built on one checks it without being told to. Internal. */
export const petSessions = new WeakMap<PetApi, SessionUserId>();

import { adminClient, makeAuthenticate } from '../_shared/auth.ts';
import { env, requireEnv } from '../_shared/env.ts';
import { disconnectGoogle } from '../_shared/google-account.ts';
import { HttpError } from '../_shared/http.ts';
import { createHandler } from './handler.ts';

const admin = adminClient();

/** Removes every object under `<bucket>/<userId>/` (avatars are stored as `{uid}/...`). */
async function emptyUserFolder(bucket: string, userId: string): Promise<void> {
  const store = admin.storage.from(bucket);
  for (;;) {
    const { data, error } = await store.list(userId, { limit: 100 });
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) return;
    const { error: rmError } = await store.remove(data.map((o: { name: string }) => `${userId}/${o.name}`));
    if (rmError) throw new Error(rmError.message);
    if (data.length < 100) return;
  }
}

Deno.serve(createHandler({
  authenticate: makeAuthenticate(admin),
  disconnectGoogle: (userId) => disconnectGoogle(admin, userId),

  // The relay exposes DELETE /users/:id/data, authorized with the Supabase service role key as Bearer.
  deleteRelayData: async (userId) => {
    const base = env('RELAY_URL');
    if (!base) {
      console.warn('RELAY_URL not set: relay data deletion skipped');
      return 'skipped';
    }
    const token = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
    const res = await fetch(`${base.replace(/\/$/, '')}/users/${encodeURIComponent(userId)}/data`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    await res.body?.cancel();
    if (!res.ok && res.status !== 404) throw new Error(`relay responded ${res.status}`);
    return 'done';
  },

  deleteStorageObjects: (userId) => emptyUserFolder('avatars', userId),

  deleteAuthUser: async (userId) => {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw new HttpError(500, 'delete_user_failed', error.message);
  },
}));

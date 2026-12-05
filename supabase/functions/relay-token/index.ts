import { adminClient, makeAuthenticate } from '../_shared/auth.ts';
import { requireEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/http.ts';
import { loadSubscription } from '../_shared/subscription.ts';
import { createHandler } from './handler.ts';

const admin = adminClient();
Deno.serve(createHandler({
  authenticate: makeAuthenticate(admin),
  loadDevice: async (userId, deviceId) => {
    const { data, error } = await admin
      .from('devices')
      .select('id,user_id,revoked_at')
      .eq('id', deviceId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw new HttpError(500, 'device_lookup_failed', error.message);
    return data;
  },
  loadSubscription: (userId) => loadSubscription(admin, userId),
  secret: () => requireEnv('RELAY_HMAC_SECRET'),
}));

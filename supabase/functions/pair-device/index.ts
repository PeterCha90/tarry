import { adminClient, makeAuthenticate, userClient } from '../_shared/auth.ts';
import { HttpError } from '../_shared/http.ts';
import { createHandler } from './handler.ts';

const admin = adminClient();

Deno.serve(createHandler({
  authenticate: makeAuthenticate(admin),

  recentFailures: async (userId, sinceMs) => {
    const { data, error } = await admin
      .from('pairing_attempts')
      .select('created_at')
      .eq('user_id', userId)
      .gt('created_at', new Date(sinceMs).toISOString());
    if (error) throw new HttpError(500, 'rate_limit_unavailable', error.message);
    return (data ?? []).map((r: { created_at: string }) => Date.parse(r.created_at));
  },
  recordFailure: async (userId, atMs) => {
    const { error } = await admin
      .from('pairing_attempts')
      .insert({ user_id: userId, created_at: new Date(atMs).toISOString() });
    if (error) throw new HttpError(500, 'rate_limit_unavailable', error.message);
  },
  clearFailures: async (userId) => {
    await admin.from('pairing_attempts').delete().eq('user_id', userId);
  },

  claim: async (jwt, a) => {
    const { data, error } = await userClient(jwt).rpc('claim_pairing_code', {
      p_code: a.code,
      p_device_name: a.deviceName,
      p_device_type: a.deviceType,
      p_platform: a.platform,
      p_public_key: a.publicKey,
    });
    if (error) return { ok: false, message: error.message };
    return { ok: true, device: data };
  },
  bindSession: async (jwt, deviceId) => {
    const { error } = await userClient(jwt).rpc('bind_device_session', { p_device_id: deviceId });
    if (error) throw new Error(error.message);
  },
}));

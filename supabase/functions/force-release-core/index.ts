import { adminClient, ephemeralAnonClient, makeAuthenticate } from '../_shared/auth.ts';
import { makeBroadcaster } from '../_shared/broadcast.ts';
import { HttpError } from '../_shared/http.ts';
import { type Challenge, createHandler } from './handler.ts';

const admin = adminClient();

function dbError(what: string, message: string): HttpError {
  return new HttpError(500, `${what}_failed`, message);
}

Deno.serve(createHandler({
  authenticate: makeAuthenticate(admin),

  verifyPassword: async (email, password) => {
    const client = ephemeralAnonClient();
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error || !data.session) return false;
    await client.auth.signOut({ scope: 'local' }).catch(() => {});   // do not leave the check's session behind
    return true;
  },
  sendOtp: async (email) => {
    const { error } = await ephemeralAnonClient().auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (error) throw new HttpError(502, 'otp_send_failed', error.message);
  },
  verifyOtp: async (email, token) => {
    const client = ephemeralAnonClient();
    const { data, error } = await client.auth.verifyOtp({ email, token, type: 'email' });
    if (error || !data.session) return false;
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
    return true;
  },

  getChallenge: async (userId) => {
    const { data, error } = await admin.from('core_release_challenges').select('*').eq('user_id', userId).maybeSingle();
    if (error) throw dbError('challenge_lookup', error.message);
    return data as Challenge | null;
  },
  saveChallenge: async (userId, patch) => {
    const { error } = await admin.from('core_release_challenges').upsert({ user_id: userId, ...patch });
    if (error) throw dbError('challenge_save', error.message);
  },
  consumeChallenge: async (userId) => {
    const { data, error } = await admin.from('core_release_challenges').delete().eq('user_id', userId).select().maybeSingle();
    if (error) throw dbError('challenge_consume', error.message);
    return data as Challenge | null;
  },

  findActiveCore: async (userId) => {
    const { data, error } = await admin
      .from('devices')
      .select('id,session_id')
      .eq('user_id', userId)
      .eq('is_core', true)
      .is('revoked_at', null)
      .maybeSingle();
    if (error) throw dbError('core_lookup', error.message);
    return data;
  },
  revokeDevice: async (userId, deviceId) => {
    const { error } = await admin
      .from('devices')
      .update({ revoked_at: new Date().toISOString(), is_core: false, push_token: null })
      .eq('id', deviceId)
      .eq('user_id', userId)
      .is('revoked_at', null);
    if (error) throw dbError('revoke', error.message);
  },
  revokeSession: async (userId, sessionId) => {
    const { data, error } = await admin.rpc('revoke_device_session', { p_user_id: userId, p_session_id: sessionId });
    if (error) throw new Error(error.message);
    return data === true;
  },

  broadcast: makeBroadcaster(),
}));

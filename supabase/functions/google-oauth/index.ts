import { adminClient, makeAuthenticate } from '../_shared/auth.ts';
import { ensureWatch, pull } from '../_shared/calendar-sync-core.ts';
import { googleConfig, makeSyncContext } from '../_shared/calendar-store.ts';
import { hmacSha256, toB64Url } from '../_shared/crypto.ts';
import { env, functionsPublicUrl, requireEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/http.ts';
import { exchangeCode } from '../_shared/google.ts';
import { disconnectGoogle, saveGoogleAccount } from '../_shared/google-account.ts';
import { createHandler, FN, type OAuthState } from './handler.ts';

const admin = adminClient();
const channelToken = async (channelId: string) =>
  toB64Url(await hmacSha256(requireEnv('TOKEN_ENCRYPTION_KEY'), `calendar-channel:${channelId}`));

Deno.serve(createHandler({
  authenticate: makeAuthenticate(admin),
  clientId: () => googleConfig().clientId,
  // must be registered as an authorized redirect URI in the Google Cloud console
  callbackUrl: () => env('GOOGLE_REDIRECT_URI') ?? `${functionsPublicUrl()}/${FN}/callback`,
  extraRedirectPrefixes: () => (env('OAUTH_EXTRA_REDIRECT_PREFIXES') ?? '').split(',').map((s) => s.trim()).filter(Boolean),

  saveState: async (s: OAuthState) => {
    // expired leftovers of this user are dropped on the way
    await admin.from('oauth_states').delete().eq('user_id', s.user_id).lt('expires_at', new Date().toISOString());
    const { error } = await admin.from('oauth_states').insert(s);
    if (error) throw new HttpError(500, 'state_save_failed', error.message);
  },
  consumeState: async (state) => {
    const { data, error } = await admin.from('oauth_states').delete().eq('state', state).select().maybeSingle();
    if (error) throw new HttpError(500, 'state_lookup_failed', error.message);
    return data as OAuthState | null;
  },
  exchangeCode: (p) => exchangeCode(googleConfig(), p),
  saveAccount: (userId, p) => saveGoogleAccount(admin, userId, p),
  afterConnect: async (userId) => {
    const ctx = makeSyncContext(admin);
    const account = await ctx.store.getAccount(userId);
    if (!account) return;
    await pull(ctx, account);
    const fresh = (await ctx.store.getAccount(userId)) ?? account;
    await ensureWatch(ctx, fresh, {
      address: `${functionsPublicUrl()}/calendar-sync/webhook`,
      channelToken,
    }).catch((e) => console.warn('watch channel not created (poll fallback is active)', e));
  },
  disconnect: (userId) => disconnectGoogle(admin, userId),
}));

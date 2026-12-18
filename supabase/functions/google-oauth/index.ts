import { adminClient, makeAuthenticate } from '../_shared/auth.ts';
import { discoverCalendars, syncAccount } from '../_shared/calendar-sync-core.ts';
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
    // The calendar list is read before the browser goes back to the app, so the app finds it. The first event sync
    // of a busy calendar takes longer than a redirect should wait, so it runs after the response.
    await discoverCalendars(ctx, account);
    // watch channels that cannot be created (local dev, Google refusing) are covered by the poll fallback
    const sync = syncAccount(ctx, account, {
      watch: { address: `${functionsPublicUrl()}/calendar-sync/webhook`, channelToken },
    }).then(() => {}, (e) => console.error('initial calendar sync failed', e));
    const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
    if (runtime?.waitUntil) runtime.waitUntil(sync);
    else await sync;
  },
  disconnect: (userId) => disconnectGoogle(admin, userId),
}));

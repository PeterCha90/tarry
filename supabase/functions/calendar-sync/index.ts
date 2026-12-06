import { adminClient, makeAuthenticate } from '../_shared/auth.ts';
import { makeSyncContext } from '../_shared/calendar-store.ts';
import { hmacSha256, toB64Url } from '../_shared/crypto.ts';
import { functionsPublicUrl, requireEnv } from '../_shared/env.ts';
import { createHandler, FN } from './handler.ts';

const admin = adminClient();

/** Channel token = HMAC(TOKEN_ENCRYPTION_KEY, "calendar-channel:<id>"); Google echoes it in X-Goog-Channel-Token. */
const channelToken = async (channelId: string) =>
  toB64Url(await hmacSha256(requireEnv('TOKEN_ENCRYPTION_KEY'), `calendar-channel:${channelId}`));

Deno.serve(createHandler({
  authenticate: makeAuthenticate(admin),
  serviceRoleKey: () => requireEnv('SUPABASE_SERVICE_ROLE_KEY'),
  ctx: makeSyncContext(admin),
  channelToken,
  watch: () => Promise.resolve({ address: `${functionsPublicUrl()}/${FN}/webhook`, channelToken }),
}));

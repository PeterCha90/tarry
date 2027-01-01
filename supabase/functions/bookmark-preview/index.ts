import { adminClient, makeAuthenticate } from '../_shared/auth.ts';
import { HttpError } from '../_shared/http.ts';
import { makePinnedRequest, resolveHost } from './fetch.ts';
import { createHandler } from './handler.ts';

const admin = adminClient();
Deno.serve(createHandler({
  authenticate: makeAuthenticate(admin),
  consume: async (userId) => {
    const { data, error } = await admin.rpc('consume_bookmark_preview', { p_user_id: userId });
    if (error || typeof data !== 'number') {
      console.error('consume_bookmark_preview failed', error?.code);
      throw new HttpError(500, 'rate_check_failed');
    }
    return data;
  },
  resolve: resolveHost,
  request: makePinnedRequest(),
}));

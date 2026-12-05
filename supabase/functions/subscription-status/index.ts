import { adminClient, makeAuthenticate } from '../_shared/auth.ts';
import { loadSubscription } from '../_shared/subscription.ts';
import { createHandler } from './handler.ts';

const admin = adminClient();
Deno.serve(createHandler({
  authenticate: makeAuthenticate(admin),
  loadSubscription: (userId) => loadSubscription(admin, userId),
}));

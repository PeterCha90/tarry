import type { Authenticate } from '../_shared/auth.ts';
import { json, requireMethod, withErrors } from '../_shared/http.ts';
import { featureAccess, type SubscriptionState } from '../_shared/subscription.ts';

export interface SubscriptionStatusDeps {
  authenticate: Authenticate;
  loadSubscription: (userId: string) => Promise<SubscriptionState>;
}

/** GET/POST -> the caller's subscription state and which features it unlocks (SUB-1, SUB-4). */
export function createHandler(deps: SubscriptionStatusDeps) {
  return withErrors(async (req) => {
    requireMethod(req, 'GET', 'POST');
    const user = await deps.authenticate(req);
    const state = await deps.loadSubscription(user.id);
    return json({ ...state, features: featureAccess(state) });
  });
}

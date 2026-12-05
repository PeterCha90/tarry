import type { Subscription } from '@tarry/shared';
import { unwrapMaybe } from './errors.js';
import type { ClientContext } from './types.js';

export type SubscriptionState = 'none' | 'active' | 'trial' | 'expired';

export interface SubscriptionStatus {
  subscription: Subscription | null;
  /**
   * `none`: no row yet (dev / pre-billing account) - treated as entitled, exactly like the server
   * (`subscription_state()` gates `agent_jobs` inserts the same way).
   */
  status: SubscriptionState;
  /** SUB-1/SUB-4: AI requests, file sharing and backup are allowed. Reading existing data always is. */
  entitled: boolean;
  trial: boolean;
  expired: boolean;
  expiresAt: string | null;
  features: { read: true; ai: boolean; file_share: boolean; backup: boolean };
}

/** Mirrors the server (`supabase/functions/_shared/subscription.ts`): a lapsed `expires_at` counts as expired. */
export function deriveSubscriptionStatus(sub: Subscription | null, now: number = Date.now()): SubscriptionStatus {
  if (!sub) return build(null, 'none', null);
  const lapsed = sub.expires_at !== null && Date.parse(sub.expires_at) <= now;
  const status: SubscriptionState = sub.status === 'expired' || lapsed ? 'expired' : sub.status;
  return build(sub, status, sub.expires_at);
}

function build(sub: Subscription | null, status: SubscriptionState, expiresAt: string | null): SubscriptionStatus {
  const entitled = status !== 'expired';
  return {
    subscription: sub,
    status,
    entitled,
    trial: status === 'trial',
    expired: status === 'expired',
    expiresAt,
    features: { read: true, ai: entitled, file_share: entitled, backup: entitled },
  };
}

export interface SubscriptionApi {
  /** Account-level subscription as written by the server (clients cannot write it). */
  getStatus(): Promise<SubscriptionStatus>;
}

export function createSubscriptionApi(ctx: ClientContext): SubscriptionApi {
  return {
    async getStatus() {
      const userId = await ctx.userId();
      const row = unwrapMaybe(await ctx.supabase.from('subscriptions').select('*').eq('user_id', userId).maybeSingle());
      return deriveSubscriptionStatus(row as unknown as Subscription | null, ctx.now());
    },
  };
}

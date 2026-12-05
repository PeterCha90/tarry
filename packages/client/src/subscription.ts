import type { Subscription } from '@tarry/shared';
import { unwrapMaybe } from './errors.js';
import type { ClientContext } from './types.js';

export interface SubscriptionStatus {
  subscription: Subscription | null;
  /** SUB-1: usable features (AI requests, file share, backup) are on. */
  active: boolean;
  /** Active trial (for the "체험 중" badge). */
  trial: boolean;
  /** Expired by status or by `expires_at` (SUB-4: read-only mode). */
  expired: boolean;
  expiresAt: string | null;
}

export function deriveSubscriptionStatus(sub: Subscription | null, now: number = Date.now()): SubscriptionStatus {
  if (!sub) return { subscription: null, active: false, trial: false, expired: false, expiresAt: null };
  const past = sub.expires_at !== null && Date.parse(sub.expires_at) <= now;
  const expired = sub.status === 'expired' || past;
  return {
    subscription: sub,
    active: !expired && (sub.status === 'active' || sub.status === 'trial'),
    trial: !expired && sub.status === 'trial',
    expired,
    expiresAt: sub.expires_at,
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

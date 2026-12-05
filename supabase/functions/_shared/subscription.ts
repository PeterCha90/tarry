// Subscription gating (PRD 5.9 SUB-1 / SUB-4).
// Expired => existing data stays readable; AI requests, file sharing and memory backup stop.
// Mirrors SQL `public.subscription_state` (which gates agent_jobs inserts).

import type { AdminClient } from './deps.ts';
import { HttpError } from './http.ts';

export type SubscriptionStatus = 'none' | 'active' | 'trial' | 'expired';
export type GatedFeature = 'ai' | 'file_share' | 'backup';

export interface SubscriptionRow {
  plan: string;
  status: 'active' | 'trial' | 'expired';
  store: string | null;
  expires_at: string | null;
}

export interface SubscriptionState {
  status: SubscriptionStatus;
  entitled: boolean;
  plan: string | null;
  store: string | null;
  expires_at: string | null;
}

/**
 * `none` (no row yet: dev / pre-billing account) stays entitled so the product is usable until billing writes rows.
 * An active/trial row whose expires_at has passed is treated as expired even if the store webhook has not caught up.
 */
export function evaluateSubscription(row: SubscriptionRow | null, now = Date.now()): SubscriptionState {
  if (!row) return { status: 'none', entitled: true, plan: null, store: null, expires_at: null };
  const lapsed = row.expires_at !== null && Date.parse(row.expires_at) <= now;
  const status: SubscriptionStatus = row.status === 'expired' || lapsed ? 'expired' : row.status;
  return { status, entitled: status !== 'expired', plan: row.plan, store: row.store, expires_at: row.expires_at };
}

export function featureAccess(state: SubscriptionState): Record<GatedFeature | 'read', boolean> {
  return { read: true, ai: state.entitled, file_share: state.entitled, backup: state.entitled };
}

export async function loadSubscription(admin: AdminClient, userId: string, now = Date.now()): Promise<SubscriptionState> {
  const { data, error } = await admin
    .from('subscriptions')
    .select('plan,status,store,expires_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new HttpError(500, 'subscription_lookup_failed', error.message);
  return evaluateSubscription(data as SubscriptionRow | null, now);
}

/** Throws 403 subscription_expired when the feature is gated. */
export function assertEntitled(state: SubscriptionState, feature: GatedFeature): void {
  if (!featureAccess(state)[feature]) {
    throw new HttpError(403, 'subscription_expired', '구독이 만료되어 이 기능을 사용할 수 없어요', {
      feature,
      expires_at: state.expires_at,
    });
  }
}

import type { Subscription } from '@tarry/shared';
import type { Tone } from '@tarry/shared/tokens';

const DAY_MS = 86_400_000;

/** Subscription status row text. Billing itself lives in the store apps (PRD 5.9), this is read-only. */
export function subscriptionLabel(sub: Subscription | null, now: number = Date.now()): { label: string; detail: string; tone: Tone } {
  if (!sub) return { label: '없음', detail: '구독 정보가 없어요', tone: 'neutral' };
  const days = sub.expires_at ? Math.max(0, Math.ceil((Date.parse(sub.expires_at) - now) / DAY_MS)) : null;
  switch (sub.status) {
    case 'trial':
      return { label: '체험 중', detail: days !== null ? `체험이 ${days}일 남았어요` : '무료 체험 중이에요', tone: 'info' };
    case 'active':
      return { label: '구독 중', detail: days !== null ? `${days}일 뒤 갱신돼요` : '구독 중이에요', tone: 'success' };
    case 'expired':
      return { label: '만료됨', detail: '구독이 끝났어요', tone: 'danger' };
  }
}

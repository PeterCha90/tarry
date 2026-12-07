import type { Subscription } from '@tarry/shared';
import type { Tone } from '@tarry/shared/tokens';
import { t } from '@/i18n';

const DAY_MS = 86_400_000;

/** Subscription status row text. Billing itself lives in the store apps (PRD 5.9), this is read-only. */
export function subscriptionLabel(sub: Subscription | null, now: number = Date.now()): { label: string; detail: string; tone: Tone } {
  if (!sub) return { label: t('settings.subNone'), detail: t('settings.subNoneDetail'), tone: 'neutral' };
  const days = sub.expires_at ? Math.max(0, Math.ceil((Date.parse(sub.expires_at) - now) / DAY_MS)) : null;
  switch (sub.status) {
    case 'trial':
      return { label: t('settings.subTrial'), detail: days !== null ? t('settings.subTrialDays', { days }) : t('settings.subTrialFree'), tone: 'info' };
    case 'active':
      return { label: t('settings.subActive'), detail: days !== null ? t('settings.subActiveDays', { days }) : t('settings.subActiveNoDate'), tone: 'success' };
    case 'expired':
      return { label: t('settings.subExpired'), detail: t('settings.subExpiredDetail'), tone: 'danger' };
  }
}

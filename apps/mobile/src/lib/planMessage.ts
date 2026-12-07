import type { PlanSummary } from '@/data/ports';
import { t } from '@/i18n';
import { remainingText } from '@/i18n/sharedText';

/** Confirmation text after creating a todo/event (NOTI-9: say what time is left when reminders were skipped). */
export function planMessage(base: string, plan: PlanSummary | null): string {
  if (!plan) return base;
  if (plan.skippedCount > 0) {
    const rest = plan.schedule.length > 0 ? t('reminders.restScheduled', { count: plan.schedule.length }) : '';
    return `${remainingText(plan)} · ${t('reminders.skipped', { count: plan.skippedCount })}${rest}`;
  }
  if (plan.schedule.length > 0) return t('reminders.scheduled', { base, count: plan.schedule.length });
  return base;
}

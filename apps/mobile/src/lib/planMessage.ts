import type { PlanSummary } from '@/data/ports';

/** Confirmation text after creating a todo/event (NOTI-9: say what time is left when reminders were skipped). */
export function planMessage(base: string, plan: PlanSummary | null): string {
  if (!plan) return base;
  if (plan.skippedCount > 0) {
    const rest = plan.schedule.length > 0 ? ` 나머지 알림 ${plan.schedule.length}개는 예약했어요` : '';
    return `${plan.remainingText} · 이미 지난 알림 ${plan.skippedCount}개는 건너뛰었어요.${rest}`;
  }
  if (plan.schedule.length > 0) return `${base} · 알림 ${plan.schedule.length}개를 예약했어요`;
  return base;
}

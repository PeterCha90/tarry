/**
 * Every user-facing sentence that `@tarry/shared` builds lives behind this one module.
 * Korean still comes straight from the shared helpers (single source of truth); English is produced
 * locally until the shared helpers take a `lang` argument. After the shared i18n branch lands, replace the
 * bodies below with `reminderOffsetLabel(min, lang)`, `formatRemaining(ms, kind, lang)` and
 * `formatDurationKo(min, lang)` and delete the local English branches.
 *
 * Call sites: ui/ReminderEditor.tsx, app/(tabs)/settings.tsx, app/todo-edit.tsx, app/event-edit.tsx, lib/planMessage.ts.
 */
import { formatDurationKo, formatRemaining, reminderOffsetLabel as sharedOffsetLabel } from '@tarry/shared';
import { currentLanguage, t } from './index';

type Kind = 'due' | 'start';
const MIN_MS = 60_000;

/** "1h 30m", "2d 3h" (at most two units); Korean "1시간 30분". */
export function durationText(totalMinutes: number): string {
  if (currentLanguage() === 'ko') return formatDurationKo(totalMinutes);
  const m = Math.max(0, Math.floor(totalMinutes));
  const days = Math.floor(m / 1440);
  const hours = Math.floor((m % 1440) / 60);
  const mins = m % 60;
  const parts: string[] = [];
  if (days > 0) {
    parts.push(t('time.unitDay', { count: days }));
    if (hours > 0) parts.push(t('time.unitHour', { count: hours }));
  } else if (hours > 0) {
    parts.push(t('time.unitHour', { count: hours }));
    if (mins > 0) parts.push(t('time.unitMinute', { count: mins }));
  } else {
    parts.push(t('time.unitMinute', { count: mins }));
  }
  return parts.join(' ');
}

/** 120 -> "2시간 전" / "2h before"; 0 -> "정각" / "At time". */
export function reminderOffsetLabel(offsetMin: number): string {
  if (currentLanguage() === 'ko') return sharedOffsetLabel(offsetMin);
  return offsetMin === 0 ? t('time.offsetAtTime') : t('time.offsetBefore', { duration: durationText(offsetMin) });
}

/** The "time left" sentence of a reminder plan ("1시간 뒤 마감이에요" / "Due in 1h"). */
export function remainingText(plan: { remainingMs: number; remainingText: string }): string {
  if (currentLanguage() === 'ko') return plan.remainingText;
  // the shared Korean sentence says which kind of target this is
  const kind: Kind = plan.remainingText.includes('마감') ? 'due' : 'start';
  return remainingFor(plan.remainingMs, kind);
}

export function remainingFor(remainingMs: number, kind: Kind): string {
  if (currentLanguage() === 'ko') return formatRemaining(remainingMs, kind);
  if (remainingMs <= 0) return t(kind === 'due' ? 'time.duePassed' : 'time.startPassed');
  const totalMin = Math.floor(remainingMs / MIN_MS);
  if (totalMin < 1) return t(kind === 'due' ? 'time.dueSoon' : 'time.startSoon');
  return t(kind === 'due' ? 'time.dueRemaining' : 'time.startRemaining', { duration: durationText(totalMin) });
}

/** Reminder rules (PRD 5.6, NOTI-1..9). Pure functions, no timers. */
import { DEFAULT_LANGUAGE, type Language } from './language.js';

export const DEFAULT_REMINDER_OFFSETS_MIN: readonly number[] = [120];
export const MAX_REMINDERS_PER_ITEM = 5;

const MIN_MS = 60_000;

export type ReminderTargetKind = 'due' | 'start';

export interface PlannedReminder {
  offset_min: number;
  fire_at: string; // ISO UTC
}

export interface SkippedReminder extends PlannedReminder {
  reason: 'past';
}

export interface RejectedOffset {
  offset_min: number;
  reason: 'invalid' | 'duplicate' | 'over_limit';
}

export interface ReminderPlan {
  /** Reminders that are still in the future: schedule these (sorted by fire_at asc). */
  schedule: PlannedReminder[];
  /** NOTI-9: reminders whose time had already passed (sorted by fire_at asc). */
  skipped: SkippedReminder[];
  /** Offsets dropped before planning (bad value, duplicate, beyond max 5). */
  rejected: RejectedOffset[];
  /** True when the target time itself is already past or equal to now. */
  targetPassed: boolean;
  /** Milliseconds until the target (negative when passed). */
  remainingMs: number;
  /** "Time left" sentence in the requested language, e.g. "1시간 뒤 마감이에요" / "Due in 1 hour". */
  remainingText: string;
}

export interface PlanRemindersInput {
  /** Due (todo) or start (event) time. */
  targetAt: string | Date | number;
  /** Offsets in minutes before the target. Defaults to [120]. */
  offsetsMin?: readonly number[];
  now?: string | Date | number;
  kind?: ReminderTargetKind;
  maxReminders?: number;
  /** Language of `remainingText`. Default 'ko'. */
  lang?: Language;
}

function toMs(t: string | Date | number): number {
  if (typeof t === 'number') return t;
  return t instanceof Date ? t.getTime() : Date.parse(t);
}

/**
 * Decide which reminders to schedule and which to skip (NOTI-9).
 * - offsets are de-duplicated (first occurrence wins), then capped at 5;
 * - a reminder whose fire time is <= now is skipped (never sent late);
 * - reminders still in the future are scheduled normally.
 */
export function planReminders(input: PlanRemindersInput): ReminderPlan {
  const kind = input.kind ?? 'due';
  const max = input.maxReminders ?? MAX_REMINDERS_PER_ITEM;
  const target = toMs(input.targetAt);
  const now = toMs(input.now ?? Date.now());
  if (Number.isNaN(target) || Number.isNaN(now)) throw new Error('invalid date');

  const offsets = input.offsetsMin ?? DEFAULT_REMINDER_OFFSETS_MIN;
  const rejected: RejectedOffset[] = [];
  const accepted: number[] = [];
  const seen = new Set<number>();
  for (const o of offsets) {
    if (!Number.isInteger(o) || o < 0) {
      rejected.push({ offset_min: o, reason: 'invalid' });
    } else if (seen.has(o)) {
      rejected.push({ offset_min: o, reason: 'duplicate' });
    } else if (accepted.length >= max) {
      rejected.push({ offset_min: o, reason: 'over_limit' });
    } else {
      seen.add(o);
      accepted.push(o);
    }
  }

  const schedule: PlannedReminder[] = [];
  const skipped: SkippedReminder[] = [];
  for (const o of accepted) {
    const fireMs = target - o * MIN_MS;
    const item = { offset_min: o, fire_at: new Date(fireMs).toISOString() };
    if (fireMs <= now) skipped.push({ ...item, reason: 'past' });
    else schedule.push(item);
  }
  const byFire = (a: PlannedReminder, b: PlannedReminder) => Date.parse(a.fire_at) - Date.parse(b.fire_at);
  schedule.sort(byFire);
  skipped.sort(byFire);

  const remainingMs = target - now;
  return {
    schedule,
    skipped,
    rejected,
    targetPassed: remainingMs <= 0,
    remainingMs,
    remainingText: formatRemaining(remainingMs, kind, input.lang),
  };
}

/**
 * "Time left" sentence.
 *  ko due : "1시간 뒤 마감이에요" / "곧 마감이에요" / "이미 마감이 지났어요"
 *  ko start: "30분 뒤 시작해요" / "곧 시작해요" / "이미 시작했어요"
 *  en due : "Due in 1 hour" / "Due any moment now" / "Already past due"
 *  en start: "Starts in 30 minutes" / "Starting any moment now" / "Already started"
 * At most two units ("1시간 30분", "2 days 3 hours"); minutes round down.
 */
export function formatRemaining(
  remainingMs: number,
  kind: ReminderTargetKind = 'due',
  lang: Language = DEFAULT_LANGUAGE,
): string {
  const due = kind === 'due';
  if (lang === 'en') {
    if (remainingMs <= 0) return due ? 'Already past due' : 'Already started';
    const totalMin = Math.floor(remainingMs / MIN_MS);
    if (totalMin < 1) return due ? 'Due any moment now' : 'Starting any moment now';
    return `${due ? 'Due in' : 'Starts in'} ${formatDuration(totalMin, 'en')}`;
  }
  if (remainingMs <= 0) return due ? '이미 마감이 지났어요' : '이미 시작했어요';
  const totalMin = Math.floor(remainingMs / MIN_MS);
  if (totalMin < 1) return due ? '곧 마감이에요' : '곧 시작해요';
  return `${formatDuration(totalMin, 'ko')} 뒤 ${due ? '마감이에요' : '시작해요'}`;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * 90 -> "1시간 30분" / "1 hour 30 minutes", 1500 -> "1일 1시간" / "1 day 1 hour",
 * 120 -> "2시간" / "2 hours", 5 -> "5분" / "5 minutes". Max two units.
 */
export function formatDuration(totalMinutes: number, lang: Language = DEFAULT_LANGUAGE): string {
  const m = Math.max(0, Math.floor(totalMinutes));
  const days = Math.floor(m / 1440);
  const hours = Math.floor((m % 1440) / 60);
  const mins = m % 60;
  const ko = lang !== 'en';
  const d = (n: number) => (ko ? `${n}일` : plural(n, 'day'));
  const h = (n: number) => (ko ? `${n}시간` : plural(n, 'hour'));
  const mi = (n: number) => (ko ? `${n}분` : plural(n, 'minute'));
  const parts: string[] = [];
  if (days > 0) {
    parts.push(d(days));
    if (hours > 0) parts.push(h(hours));
  } else if (hours > 0) {
    parts.push(h(hours));
    if (mins > 0) parts.push(mi(mins));
  } else {
    parts.push(mi(mins));
  }
  return parts.join(' ');
}

/** Alias kept for existing callers: `formatDurationKo(90)` -> "1시간 30분" (pass `lang` for English). */
export function formatDurationKo(totalMinutes: number, lang: Language = DEFAULT_LANGUAGE): string {
  return formatDuration(totalMinutes, lang);
}

/** Label for an offset: 120 -> "2시간 전" / "2 hours before", 0 -> "정각" / "At time". */
export function reminderOffsetLabel(offsetMin: number, lang: Language = DEFAULT_LANGUAGE): string {
  if (offsetMin === 0) return lang === 'en' ? 'At time' : '정각';
  return lang === 'en' ? `${formatDuration(offsetMin, 'en')} before` : `${formatDuration(offsetMin, 'ko')} 전`;
}

export type OffsetUnit = 'minute' | 'hour' | 'day';

/** NOTI-8: custom interval input -> minutes. Returns null when invalid. */
export function offsetFromInput(value: number, unit: OffsetUnit): number | null {
  if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) return null;
  const mult = unit === 'minute' ? 1 : unit === 'hour' ? 60 : 1440;
  const out = value * mult;
  return out <= 60 * 24 * 365 ? out : null;
}

export function canAddReminder(currentCount: number, max = MAX_REMINDERS_PER_ITEM): boolean {
  return currentCount < max;
}

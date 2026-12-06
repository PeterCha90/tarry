/** Reminder rules (PRD 5.6, NOTI-1..9). Pure functions, no timers. */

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
  /** Korean "남은 시간" sentence, e.g. "1시간 뒤 마감이에요". */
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
    remainingText: formatRemaining(remainingMs, kind),
  };
}

/**
 * Korean "남은 시간" sentence.
 *  due : "1시간 뒤 마감이에요" / "곧 마감이에요" / "이미 마감이 지났어요"
 *  start: "30분 뒤 시작해요" / "곧 시작해요" / "이미 시작했어요"
 * At most two units ("1시간 30분", "2일 3시간"); minutes round down.
 */
export function formatRemaining(remainingMs: number, kind: ReminderTargetKind = 'due'): string {
  if (remainingMs <= 0) return kind === 'due' ? '이미 마감이 지났어요' : '이미 시작했어요';
  const totalMin = Math.floor(remainingMs / MIN_MS);
  if (totalMin < 1) return kind === 'due' ? '곧 마감이에요' : '곧 시작해요';
  return `${formatDurationKo(totalMin)} 뒤 ${kind === 'due' ? '마감이에요' : '시작해요'}`;
}

/** 90 -> "1시간 30분", 1500 -> "1일 1시간", 120 -> "2시간", 5 -> "5분". Max two units. */
export function formatDurationKo(totalMinutes: number): string {
  const m = Math.max(0, Math.floor(totalMinutes));
  const days = Math.floor(m / 1440);
  const hours = Math.floor((m % 1440) / 60);
  const mins = m % 60;
  const parts: string[] = [];
  if (days > 0) {
    parts.push(`${days}일`);
    if (hours > 0) parts.push(`${hours}시간`);
  } else if (hours > 0) {
    parts.push(`${hours}시간`);
    if (mins > 0) parts.push(`${mins}분`);
  } else {
    parts.push(`${mins}분`);
  }
  return parts.join(' ');
}

/** Label for an offset: 120 -> "2시간 전", 0 -> "정각". */
export function reminderOffsetLabel(offsetMin: number): string {
  return offsetMin === 0 ? '정각' : `${formatDurationKo(offsetMin)} 전`;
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

/**
 * The ONLY place where PC calls @tarry/shared helpers that return user-facing text.
 * @tarry/shared currently returns Korean only, so for English this module formats locally.
 * After the shared `lang` param lands, replace the English branches with
 * `formatRemaining(ms, kind, lang)` / `reminderOffsetLabel(min, lang)` (one-file change).
 */
import { formatRemaining as sharedFormatRemaining, reminderOffsetLabel as sharedReminderOffsetLabel, type ReminderTargetKind } from '@tarry/shared';
import { currentLanguage, t, type Lang } from './index';

const MIN_MS = 60_000;

/** 90 -> "1 hr 30 min", 1500 -> "1 day 1 hr", 5 -> "5 min". Max two units. */
function durationEn(totalMinutes: number): string {
  const m = Math.max(0, Math.floor(totalMinutes));
  const days = Math.floor(m / 1440);
  const hours = Math.floor((m % 1440) / 60);
  const mins = m % 60;
  const day = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
  const hr = (n: number) => `${n} ${n === 1 ? 'hr' : 'hrs'}`;
  const parts: string[] = [];
  if (days > 0) {
    parts.push(day(days));
    if (hours > 0) parts.push(hr(hours));
  } else if (hours > 0) {
    parts.push(hr(hours));
    if (mins > 0) parts.push(`${mins} min`);
  } else {
    parts.push(`${mins} min`);
  }
  return parts.join(' ');
}

/** "1시간 뒤 마감이에요" / "Due in 1 hr". */
export function remainingText(remainingMs: number, kind: ReminderTargetKind = 'due', lang: Lang = currentLanguage()): string {
  if (lang === 'ko') return sharedFormatRemaining(remainingMs, kind);
  if (remainingMs <= 0) return kind === 'due' ? 'Already past due' : 'Already started';
  const totalMin = Math.floor(remainingMs / MIN_MS);
  if (totalMin < 1) return kind === 'due' ? 'Due any moment' : 'Starting any moment';
  return kind === 'due' ? `Due in ${durationEn(totalMin)}` : `Starts in ${durationEn(totalMin)}`;
}

/** 120 -> "2시간 전" / "2 hrs before", 0 -> "정각" / "At time". */
export function offsetLabel(offsetMin: number, lang: Lang = currentLanguage()): string {
  if (lang === 'ko') return sharedReminderOffsetLabel(offsetMin);
  return offsetMin === 0 ? 'At time' : `${durationEn(offsetMin)} before`;
}

const DOG_LABEL_KEY = {
  'dog-01': 'dogs.shiba', 'dog-02': 'dogs.golden', 'dog-03': 'dogs.pug', 'dog-04': 'dogs.dalmatian', 'dog-05': 'dogs.husky',
  'dog-06': 'dogs.poodle', 'dog-07': 'dogs.corgi', 'dog-08': 'dogs.beagle', 'dog-09': 'dogs.collie', 'dog-10': 'dogs.dachshund',
} as const;

/** Dog preset name (the shared preset table only has Korean labels). */
export function dogLabel(id: string, fallback: string): string {
  const key = (DOG_LABEL_KEY as Record<string, (typeof DOG_LABEL_KEY)[keyof typeof DOG_LABEL_KEY]>)[id];
  return key ? t(key) : fallback;
}

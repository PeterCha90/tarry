/** Date/time formatting in the active app language (see `@/i18n`). */
import { currentLanguage, localeTag, t } from '@/i18n';

const DAY_MS = 86_400_000;

export function startOfDay(d: Date | number): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function addDays(d: Date | number, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

export function sameDay(a: Date | number, b: Date | number): boolean {
  return startOfDay(a).getTime() === startOfDay(b).getTime();
}

/** Month label inside a date sentence: the number in Korean ("12월"), the short name in English ("Dec"). */
function monthWord(m: number, style: 'short' | 'long' = 'short'): string {
  if (currentLanguage() === 'ko') return String(m + 1);
  return new Intl.DateTimeFormat(localeTag(), { month: style }).format(new Date(2024, m, 1));
}

/** Short weekday name for `getDay()` index 0 (Sunday) to 6: "일" / "Sun". */
export function weekdayShort(day: number): string {
  return new Intl.DateTimeFormat(localeTag(), { weekday: 'short' }).format(new Date(2024, 0, 7 + day));
}

/** Weekday names Sunday first, in the active language. */
export function weekdaysShort(): string[] {
  return [0, 1, 2, 3, 4, 5, 6].map(weekdayShort);
}

/** "Monday" / "월요일" */
export function weekdayLong(day: number): string {
  if (currentLanguage() === 'ko') return t('time.weekdayLong', { weekday: weekdayShort(day) });
  return new Intl.DateTimeFormat(localeTag(), { weekday: 'long' }).format(new Date(2024, 0, 7 + day));
}

/** "오후 3:05" / "3:05 PM" (composed by hand: Intl uses a narrow no-break space before PM in newer ICU) */
export function formatTime(d: Date | number | string): string {
  const x = new Date(d);
  const h = x.getHours();
  const m = String(x.getMinutes()).padStart(2, '0');
  const period = t(h < 12 ? 'time.am' : 'time.pm');
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return t('time.clock', { period, h: h12, m });
}

/** "12월 8일 (월)" / "Mon, Dec 8" */
export function formatDateShort(d: Date | number | string): string {
  const x = new Date(d);
  return t('time.dateShort', { month: monthWord(x.getMonth()), day: x.getDate(), weekday: weekdayShort(x.getDay()) });
}

/** "12월 8일" / "Dec 8" */
export function formatMonthDay(d: Date | number | string): string {
  const x = new Date(d);
  return t('time.dateNoWeekday', { month: monthWord(x.getMonth()), day: x.getDate() });
}

/** "2026년 12월" / "December 2026" */
export function formatMonth(d: Date | number): string {
  const x = new Date(d);
  return t('time.monthYear', { year: x.getFullYear(), month: monthWord(x.getMonth(), 'long') });
}

/** Month name used by week ranges: "5" in Korean, "May" in English. */
export function monthName(m: number): string {
  return monthWord(m);
}

/** Relative day label for due dates: "오늘 오후 3:00", "Today 3:00 PM", "12월 8일 (월) …". */
export function formatDue(iso: string, now: number = Date.now()): string {
  const d = new Date(iso);
  const diffDays = Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / DAY_MS);
  const time = formatTime(d);
  if (diffDays === 0) return t('time.today', { time });
  if (diffDays === 1) return t('time.tomorrow', { time });
  if (diffDays === -1) return t('time.yesterday', { time });
  return `${formatDateShort(d)} ${time}`;
}

export function formatEventRange(startIso: string, endIso: string, allDay: boolean): string {
  if (allDay) return t('time.allDay');
  const s = new Date(startIso);
  const e = new Date(endIso);
  return sameDay(s, e) ? `${formatTime(s)} - ${formatTime(e)}` : `${formatDateShort(s)} ${formatTime(s)} - ${formatDateShort(e)} ${formatTime(e)}`;
}

export function hostOf(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0] ?? url;
}

/** "방금", "5분 전", "3시간 전", "2일 전", else "12월 8일" (English: "Just now", "5m ago", ..., "Dec 8"). */
export function formatAgo(iso: string, now: number = Date.now()): string {
  const diff = now - Date.parse(iso);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return t('time.justNow');
  if (min < 60) return t('time.minutesAgo', { count: min });
  const h = Math.floor(min / 60);
  if (h < 24) return t('time.hoursAgo', { count: h });
  const days = Math.floor(h / 24);
  if (days < 7) return t('time.daysAgo', { count: days });
  return formatMonthDay(iso);
}

/**
 * When a memory was saved: "오늘 오후 4:45" / "Today 4:45 PM", "12월 8일 (월) 오후 3:00",
 * another year "2025년 12월 31일 (수)" / "Wed, Dec 31, 2025". null when the date is missing or invalid.
 */
export function formatWhen(iso: string | null | undefined, now: number = Date.now()): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getFullYear() !== new Date(now).getFullYear()) {
    return t('time.dateYear', { year: d.getFullYear(), month: monthWord(d.getMonth()), day: d.getDate(), weekday: weekdayShort(d.getDay()) });
  }
  return formatDue(iso, now);
}

const MB = 1024 ** 2;
const GB = 1024 ** 3;

/** Sizes of the file drawer: "320MB", "1GB", "1.5GB". */
export function formatStorageSize(bytes: number): string {
  return bytes >= GB ? `${Number((bytes / GB).toFixed(1))}GB` : `${Math.round(bytes / MB)}MB`;
}

export function isUrl(s: string): boolean {
  return /^https?:\/\/\S+\.\S+/.test(s.trim());
}

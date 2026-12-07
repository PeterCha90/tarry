/** Korean/English formatting + local-date helpers (all calendar math is in the device's local time zone). */
import { dictionaries, type Language } from './i18n.js';

const DAY_MS = 86_400_000;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;
const WEEKDAYS_EN = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const WEEKDAYS_EN_LONG = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds());
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Local `YYYY-MM-DD`. */
export function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Parse `YYYY-MM-DD` as a local date; null when invalid. */
export function parseIsoDate(s: string | undefined | null): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? date : null;
}

/** Parse a `YYYY-MM-DD` or any Date.parse-able string; null when invalid. */
export function parseDateLike(s: string | undefined | null): Date | null {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return parseIsoDate(s);
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t);
}

export function weekdayKo(d: Date, lang: Language = 'ko'): string {
  return (lang === 'en' ? WEEKDAYS_EN_LONG : WEEKDAYS)[d.getDay()] as string;
}

export const WEEKDAY_LABELS: readonly string[] = WEEKDAYS;

/** Short weekday headers for calendar grids (Sunday first). */
export function weekdayLabels(lang: Language = 'ko'): readonly string[] {
  return lang === 'en' ? WEEKDAYS_EN : WEEKDAYS;
}

/** "12월 5일 (금)" */
export function formatDateKo(d: Date, now: Date = new Date(), lang: Language = 'ko'): string {
  if (lang === 'en') {
    const y = d.getFullYear() === now.getFullYear() ? '' : `, ${d.getFullYear()}`;
    return `${weekdayKo(d, 'en')}, ${MONTHS_EN[d.getMonth()]} ${d.getDate()}${y}`;
  }
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}년 `;
  return `${year}${d.getMonth() + 1}월 ${d.getDate()}일 (${weekdayKo(d)})`;
}

/** "오후 3:05" */
export function formatTimeKo(d: Date, lang: Language = 'ko'): string {
  const h = d.getHours();
  if (lang === 'en') return `${h % 12 === 0 ? 12 : h % 12}:${pad2(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
  const period = h < 12 ? '오전' : '오후';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${period} ${h12}:${pad2(d.getMinutes())}`;
}

export function formatDateTimeKo(d: Date, now: Date = new Date(), lang: Language = 'ko'): string {
  return `${formatDateKo(d, now, lang)} ${formatTimeKo(d, lang)}`;
}

/** "방금 전", "5분 전", "3시간 전", "어제", "2일 전", "3분 뒤", "내일", "12월 5일 (금)". */
export function formatRelativeKo(d: Date, now: Date = new Date(), lang: Language = 'ko'): string {
  if (lang === 'en') return formatRelativeEn(d, now);
  const diff = d.getTime() - now.getTime();
  const abs = Math.abs(diff);
  const future = diff > 0;
  if (abs < 60_000) return future ? '곧' : '방금 전';
  const min = Math.floor(abs / 60_000);
  if (min < 60) return `${min}분 ${future ? '뒤' : '전'}`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}시간 ${future ? '뒤' : '전'}`;
  const dayDiff = Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / DAY_MS);
  if (dayDiff === 0) return '오늘';
  if (dayDiff === -1) return '어제';
  if (dayDiff === 1) return '내일';
  if (Math.abs(dayDiff) < 7) return `${Math.abs(dayDiff)}일 ${dayDiff > 0 ? '뒤' : '전'}`;
  return formatDateKo(d, now);
}

function formatRelativeEn(d: Date, now: Date): string {
  const diff = d.getTime() - now.getTime();
  const abs = Math.abs(diff);
  const future = diff > 0;
  const ago = (v: string) => (future ? `in ${v}` : `${v} ago`);
  if (abs < 60_000) return future ? 'soon' : 'just now';
  const min = Math.floor(abs / 60_000);
  if (min < 60) return ago(`${min} min`);
  const hours = Math.floor(min / 60);
  if (hours < 24) return ago(`${hours} hr`);
  const dayDiff = Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / DAY_MS);
  if (dayDiff === 0) return 'Today';
  if (dayDiff === -1) return 'Yesterday';
  if (dayDiff === 1) return 'Tomorrow';
  if (Math.abs(dayDiff) < 7) return ago(`${Math.abs(dayDiff)} days`);
  return formatDateKo(d, now, 'en');
}

/** "1,234" (no Intl dependency so output is identical on every JS engine). */
export function formatNumber(n: number, maxFraction = 2): string {
  if (!Number.isFinite(n)) return String(n);
  const fixed = Math.abs(n).toFixed(maxFraction);
  const [intPart = '0', frac] = fixed.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const trimmed = frac ? frac.replace(/0+$/, '') : '';
  return `${n < 0 ? '-' : ''}${grouped}${trimmed ? `.${trimmed}` : ''}`;
}

/** Compact axis label: 1200 -> "1.2천"? Korean style: 12000 -> "1.2만". */
export function formatCompact(n: number, lang: Language = 'ko'): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  const trim = (v: number) => String(Math.round(v * 10) / 10);
  if (lang === 'en') {
    if (a >= 1e9) return `${sign}${trim(a / 1e9)}B`;
    if (a >= 1e6) return `${sign}${trim(a / 1e6)}M`;
    if (a >= 1e4) return `${sign}${trim(a / 1e3)}K`;
    if (a >= 1e3) return `${sign}${formatNumber(a, 0)}`;
    return formatNumber(n, 1);
  }
  if (a >= 1e8) return `${sign}${trim(a / 1e8)}억`;
  if (a >= 1e4) return `${sign}${trim(a / 1e4)}만`;
  if (a >= 1e3) return `${sign}${formatNumber(a, 0)}`;
  return formatNumber(n, 1);
}

/** Value with a unit: `원`/`개`/`시간` follow the number, `%` too. */
export function formatWithUnit(n: number, unit?: string): string {
  const s = formatNumber(n);
  return unit ? `${s}${unit}` : s;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10}${units[i]}`;
}

/** Clock text for the Timer component: "01:02:03" or "02:03" (< 1 h). */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(sec)}` : `${pad2(m)}:${pad2(sec)}`;
}

/** Stringify a Dyn value for display (KeyValue, Table cells). */
export function displayValue(v: unknown, lang: Language = 'ko'): string {
  if (v === null || v === undefined) return '-';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return formatNumber(v);
  if (typeof v === 'boolean') return v ? dictionaries[lang].yes : dictionaries[lang].no;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/** Offset used when composing local ISO strings: `+09:00`. */
export function localOffset(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${sign}${pad2(Math.floor(a / 60))}:${pad2(a % 60)}`;
}

/** `2026-12-05T09:30:00+09:00` in the device time zone. */
export function toLocalIso(d: Date): string {
  return `${toIsoDate(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:00${localOffset(d)}`;
}

import { currentLanguage, intlLocale, t } from '../i18n';

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** "오후 3:05" (ko) / "3:05 PM" (en) */
export function formatTime(d: Date): string {
  return new Intl.DateTimeFormat(intlLocale(), { hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
}

/** "19:05" */
export function formatTime24(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** "12월 5일 (금)" (ko) / "Fri, Dec 5" (en) */
export function formatDate(d: Date, withWeekday = true): string {
  if (currentLanguage() === 'ko') {
    const base = `${d.getMonth() + 1}월 ${d.getDate()}일`;
    return withWeekday ? `${base} (${weekdayName(d.getDay())})` : base;
  }
  return new Intl.DateTimeFormat(intlLocale(), withWeekday ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' }).format(d);
}

/** Short weekday name for a Sunday-based index (0 = Sunday): "일" / "Sun". */
export function weekdayName(i: number): string {
  // 2023-01-01 was a Sunday
  return new Intl.DateTimeFormat(intlLocale(), { weekday: 'short' }).format(new Date(2023, 0, 1 + (((i % 7) + 7) % 7)));
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

export function addMonths(d: Date, n: number): Date {
  const x = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
  x.setDate(Math.min(d.getDate(), last));
  return x;
}

/** Sunday-start week containing `d`. */
export function startOfWeek(d: Date): Date {
  return addDays(startOfDay(d), -d.getDay());
}

/** "오전 3시" (ko) / "3 AM" (en) for the 0-23 hour. */
export function formatHour(h: number): string {
  return new Intl.DateTimeFormat(intlLocale(), { hour: 'numeric', hour12: true }).format(new Date(2023, 0, 1, h));
}

/** "오늘", "내일", "어제" or "12월 5일 (금)" (localized). */
export function relativeDay(d: Date, now: Date = new Date()): string {
  const diff = Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (diff === 0) return t('format.today');
  if (diff === 1) return t('format.tomorrow');
  if (diff === -1) return t('format.yesterday');
  return formatDate(d);
}

/** "오늘 오후 4:45" / "Today 4:45 PM"; another year: "2025년 12월 5일 (금)" / "Fri, Dec 5, 2025". null for an invalid date. */
export function formatWhen(iso: string, now: Date = new Date()): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getFullYear() !== now.getFullYear()) {
    if (currentLanguage() === 'ko') return `${d.getFullYear()}년 ${formatDate(d)}`;
    return new Intl.DateTimeFormat(intlLocale(), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(d);
  }
  return `${relativeDay(d, now)} ${formatTime(d)}`;
}

/** Local `YYYY-MM-DDTHH:mm` for <input type="datetime-local">. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** The time given to a due date picked without one: the next full hour, capped at 23:00 so it stays on that day. */
export function defaultDueTime(now: Date = new Date()): string {
  return `${pad2(Math.min(now.getHours() + 1, 23))}:00`;
}

/** The date given to a due time (`HH:mm`) picked without one: today, or tomorrow when that time has already passed. */
export function defaultDueDate(time: string, now: Date = new Date()): string {
  const [h = 0, m = 0] = time.split(':').map(Number);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
  const d = today.getTime() > now.getTime() ? today : addDays(today, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

/** Storage amounts the way the plan is sold: "320MB", "1GB", "1.5GB". */
export function formatStorageSize(bytes: number): string {
  const mb = Math.round(bytes / 1024 / 1024);
  return mb < 1024 ? `${mb}MB` : `${Number((bytes / 1024 ** 3).toFixed(1))}GB`;
}

export function lastSeenText(iso: string | null, now: Date = new Date()): string {
  if (!iso) return t('format.neverSeen');
  const min = Math.floor((now.getTime() - Date.parse(iso)) / 60_000);
  if (min < 2) return t('format.justNow');
  if (min < 60) return t('format.minutesAgo', { count: min });
  if (min < 1440) return t('format.hoursAgo', { count: Math.floor(min / 60) });
  return t('format.daysAgo', { count: Math.floor(min / 1440) });
}

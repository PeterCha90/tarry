/** Korean date/time formatting without Intl (consistent on Hermes and in tests). */

export const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'] as const;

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

/** "오후 3:05" */
export function formatTime(d: Date | number | string): string {
  const x = new Date(d);
  const h = x.getHours();
  const m = String(x.getMinutes()).padStart(2, '0');
  const period = h < 12 ? '오전' : '오후';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${period} ${h12}:${m}`;
}

/** "12월 8일 (월)" */
export function formatDateShort(d: Date | number | string): string {
  const x = new Date(d);
  return `${x.getMonth() + 1}월 ${x.getDate()}일 (${WEEKDAYS_KO[x.getDay()]})`;
}

/** "2026년 12월" */
export function formatMonth(d: Date | number): string {
  const x = new Date(d);
  return `${x.getFullYear()}년 ${x.getMonth() + 1}월`;
}

/** Relative day label for due dates: "오늘 오후 3:00", "내일 …", "12월 8일 (월) …". */
export function formatDue(iso: string, now: number = Date.now()): string {
  const d = new Date(iso);
  const diffDays = Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / DAY_MS);
  const time = formatTime(d);
  if (diffDays === 0) return `오늘 ${time}`;
  if (diffDays === 1) return `내일 ${time}`;
  if (diffDays === -1) return `어제 ${time}`;
  return `${formatDateShort(d)} ${time}`;
}

export function formatEventRange(startIso: string, endIso: string, allDay: boolean): string {
  if (allDay) return '하루 종일';
  const s = new Date(startIso);
  const e = new Date(endIso);
  return sameDay(s, e) ? `${formatTime(s)} - ${formatTime(e)}` : `${formatDateShort(s)} ${formatTime(s)} - ${formatDateShort(e)} ${formatTime(e)}`;
}

export function hostOf(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0] ?? url;
}

/** "방금", "5분 전", "3시간 전", "2일 전", else "12월 8일". */
export function formatAgo(iso: string, now: number = Date.now()): string {
  const diff = now - Date.parse(iso);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}시간 전`;
  const days = Math.floor(h / 24);
  if (days < 7) return `${days}일 전`;
  const d = new Date(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
}

export function isUrl(s: string): boolean {
  return /^https?:\/\/\S+\.\S+/.test(s.trim());
}

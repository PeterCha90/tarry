const KO_DAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** "오후 3:05" */
export function formatTime(d: Date): string {
  const h = d.getHours();
  const ap = h < 12 ? '오전' : '오후';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${ap} ${h12}:${pad2(d.getMinutes())}`;
}

/** "19:05" */
export function formatTime24(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** "12월 5일 (금)" */
export function formatDateKo(d: Date, withWeekday = true): string {
  const base = `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return withWeekday ? `${base} (${KO_DAYS[d.getDay()]})` : base;
}

export function weekdayKo(i: number): string {
  return KO_DAYS[i] ?? '';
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

/** "오늘", "내일", "어제" or "12월 5일 (금)". */
export function relativeDay(d: Date, now: Date = new Date()): string {
  const diff = Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (diff === 0) return '오늘';
  if (diff === 1) return '내일';
  if (diff === -1) return '어제';
  return formatDateKo(d);
}

/** "오늘 오후 4:45", "12월 5일 (금) 오후 4:45"; another year: "2025년 12월 5일 (금)". null for an invalid date. */
export function formatWhenKo(iso: string, now: Date = new Date()): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getFullYear() !== now.getFullYear()) return `${d.getFullYear()}년 ${formatDateKo(d)}`;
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

export function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

export function lastSeenText(iso: string | null, now: Date = new Date()): string {
  if (!iso) return '접속 기록 없음';
  const min = Math.floor((now.getTime() - Date.parse(iso)) / 60_000);
  if (min < 2) return '방금 전';
  if (min < 60) return `${min}분 전`;
  if (min < 1440) return `${Math.floor(min / 60)}시간 전`;
  return `${Math.floor(min / 1440)}일 전`;
}

import type { CalendarEvent } from '@tarry/shared';
import { addDays, startOfDay } from '@/lib/format';

export type CalendarView = 'month' | 'week' | 'day';

/** 6 weeks x 7 days (Sun-first) covering the month of `cursor`. */
export function monthGrid(cursor: Date): Date[] {
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const start = addDays(first, -first.getDay());
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** The 7 days (Sun-first) of the week containing `cursor`. */
export function weekDays(cursor: Date): Date[] {
  const start = addDays(startOfDay(cursor), -cursor.getDay());
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** Events overlapping the given calendar day, all-day first, then by start time. */
export function eventsOnDay(events: CalendarEvent[], day: Date): CalendarEvent[] {
  const s = startOfDay(day).getTime();
  const e = addDays(startOfDay(day), 1).getTime();
  return events
    .filter((ev) => Date.parse(ev.start_at) < e && Math.max(Date.parse(ev.end_at), Date.parse(ev.start_at) + 1) > s)
    .sort((a, b) => Number(b.all_day) - Number(a.all_day) || Date.parse(a.start_at) - Date.parse(b.start_at));
}

/** Move the cursor by one unit of the current view. */
export function shiftCursor(cursor: Date, view: CalendarView, dir: 1 | -1): Date {
  const d = new Date(cursor);
  if (view === 'month') {
    d.setDate(1);
    d.setMonth(d.getMonth() + dir);
    return d;
  }
  return addDays(d, view === 'week' ? 7 * dir : dir);
}

export interface PositionedEvent {
  event: CalendarEvent;
  /** minutes from the top of the day (0..1440) */
  top: number;
  /** minutes tall, at least `minHeight` */
  height: number;
  col: number;
  cols: number;
}

/** Greedy column packing of one day's timed events (mirrors the PC week view). */
export function layoutDay(events: CalendarEvent[], day: Date, minHeight = 24): PositionedEvent[] {
  const dayStart = startOfDay(day).getTime();
  const timed = eventsOnDay(events, day)
    .filter((e) => !e.all_day)
    .map((event) => {
      const s = Math.max(Date.parse(event.start_at), dayStart);
      const e = Math.min(Date.parse(event.end_at), dayStart + 86_400_000);
      const top = (s - dayStart) / 60_000;
      const height = Math.max((e - s) / 60_000, minHeight);
      return { event, top, height, col: 0, cols: 1 };
    })
    .sort((a, b) => a.top - b.top || b.height - a.height);

  let cluster: PositionedEvent[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const cols = Math.max(1, ...cluster.map((c) => c.col + 1));
    for (const c of cluster) c.cols = cols;
    cluster = [];
  };
  for (const item of timed) {
    if (cluster.length && item.top >= clusterEnd) flush();
    const used = new Set(cluster.filter((c) => c.top + c.height > item.top).map((c) => c.col));
    let col = 0;
    while (used.has(col)) col += 1;
    item.col = col;
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.top + item.height);
  }
  flush();
  return timed;
}

/** All-day events touching each day of `days`. */
export function allDayByDay(events: CalendarEvent[], days: Date[]): CalendarEvent[][] {
  return days.map((d) => eventsOnDay(events, d).filter((e) => e.all_day));
}

/** "2026년 5월 3일 – 9일" or "5월 27일 – 6월 2일" (same as PC). */
export function weekRangeLabel(cursor: Date): string {
  const days = weekDays(cursor);
  const a = days[0]!;
  const b = days[6]!;
  return a.getMonth() === b.getMonth()
    ? `${a.getFullYear()}년 ${a.getMonth() + 1}월 ${a.getDate()}일 – ${b.getDate()}일`
    : `${a.getMonth() + 1}월 ${a.getDate()}일 – ${b.getMonth() + 1}월 ${b.getDate()}일`;
}

/** Gutter label: empty for 0시, otherwise 오전 N시 / 오후 N시. */
export function hourLabel(h: number): string {
  if (h === 0) return '';
  if (h < 12) return `오전 ${h}시`;
  if (h === 12) return '오후 12시';
  return `오후 ${h - 12}시`;
}

/** Pixel offset of `now` within the day grid. */
export function nowOffset(now: Date, hourPx: number): number {
  return ((now.getHours() * 60 + now.getMinutes()) / 60) * hourPx;
}

/** Initial vertical scroll: ~1.5h above now when viewing today's week, else 7:30; clamped to the grid. */
export function initialScrollY(now: Date, showsToday: boolean, hourPx: number, viewportPx: number): number {
  const focusHour = showsToday ? now.getHours() + now.getMinutes() / 60 - 1.5 : 7.5;
  const max = Math.max(0, 24 * hourPx - viewportPx);
  return Math.min(Math.max(0, focusHour * hourPx), max);
}

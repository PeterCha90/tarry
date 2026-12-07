import { occursOnLocalDay, type CalendarEvent } from '@tarry/shared';
import { addDays, monthName, startOfDay } from '@/lib/format';
import { t } from '@/i18n';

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
  // all-day events belong to their (UTC-stored) dates, timed ones to local-day overlap: see @tarry/shared calendar
  return events
    .filter((ev) => occursOnLocalDay(ev, day))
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

/** Mobile week view: this many day columns are on screen at once. */
export const PAGE_DAYS = 4;
/** The day strip spans 70 weeks: 8 back, 62 ahead (the synced event window is about -2 to +16 months). */
export const STRIP_WEEKS_BACK = 8;
export const STRIP_DAYS = 70 * 7;
const DAY_MS = 86_400_000;

/** First day (Sunday) of the scrolling strip for a given anchor. */
export function stripStart(anchor: Date): Date {
  return addDays(weekDays(anchor)[0]!, -7 * STRIP_WEEKS_BACK);
}

/** Highest first-visible index: a full page must stay inside the strip. */
export const MAX_FIRST_INDEX = STRIP_DAYS - PAGE_DAYS;

export function clampStripIndex(i: number): number {
  'worklet';
  return Math.min(Math.max(0, Math.round(i)), MAX_FIRST_INDEX);
}

/** Day index within the strip (DST-safe), clamped. */
export function stripIndexOf(start: Date, day: Date): number {
  return clampStripIndex((startOfDay(day).getTime() - startOfDay(start).getTime()) / DAY_MS);
}

export function dayAtIndex(start: Date, i: number): Date {
  return addDays(startOfDay(start), i);
}

/** First visible column for a horizontal scroll offset (nearest day). */
export function indexAtOffset(x: number, colWidth: number): number {
  'worklet';
  return colWidth > 0 ? clampStripIndex(x / colWidth) : 0;
}

export function visibleDays(start: Date, firstIndex: number, count = PAGE_DAYS): Date[] {
  return Array.from({ length: count }, (_, k) => dayAtIndex(start, firstIndex + k));
}

/** Previous/next page of PAGE_DAYS days, kept inside the strip. */
export function pageIndex(firstIndex: number, dir: 1 | -1): number {
  return clampStripIndex(firstIndex + dir * PAGE_DAYS);
}

/** "2026년 5월 3일 – 9일" or "5월 27일 – 6월 2일": `count` days from `first`. */
export function rangeLabel(first: Date, count: number): string {
  const a = startOfDay(first);
  const b = addDays(a, count - 1);
  return a.getMonth() === b.getMonth()
    ? t('time.weekRangeSameMonth', { year: a.getFullYear(), month: monthName(a.getMonth()), from: a.getDate(), to: b.getDate() })
    : t('time.weekRangeCrossMonth', { fromMonth: monthName(a.getMonth()), fromDay: a.getDate(), toMonth: monthName(b.getMonth()), toDay: b.getDate() });
}

/** The 7-day (Sun-first) week label of `cursor` (PC style). */
export function weekRangeLabel(cursor: Date): string {
  return rangeLabel(weekDays(cursor)[0]!, 7);
}

/** Gutter label: empty for 0시, otherwise 오전 N시 / 오후 N시. */
export function hourLabel(h: number): string {
  if (h === 0) return '';
  if (h < 12) return t('time.hourLabelAm', { h });
  if (h === 12) return t('time.hourLabelNoon');
  return t('time.hourLabelPm', { h: h - 12 });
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

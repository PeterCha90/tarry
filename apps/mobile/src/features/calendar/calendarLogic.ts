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

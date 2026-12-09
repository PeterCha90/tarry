import { currentLanguage, intlLocale } from '../../i18n';
import { isWritableCalendar, occursOnLocalDay, type CalendarEvent, type GoogleCalendar } from '@tarry/shared';
import { addDays, isSameDay, startOfDay, startOfWeek } from '../../lib/format';

export type CalendarView = 'month' | 'week' | 'day';

/** 6 rows x 7 columns (Sunday first) covering the month containing `anchor`. */
export function monthMatrix(anchor: Date): Date[][] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = startOfWeek(first);
  return Array.from({ length: 6 }, (_, r) => Array.from({ length: 7 }, (_, c) => addDays(start, r * 7 + c)));
}

export function weekDays(anchor: Date): Date[] {
  const s = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => addDays(s, i));
}

/** Events that touch `day` (multi-day and all-day included). */
export function eventsOnDay(events: CalendarEvent[], day: Date): CalendarEvent[] {
  // all-day events belong to their (UTC-stored) dates, timed ones to local-day overlap: see @tarry/shared calendar
  return events
    .filter((ev) => occursOnLocalDay(ev, day))
    .sort((a, b) => Number(b.all_day) - Number(a.all_day) || Date.parse(a.start_at) - Date.parse(b.start_at));
}

export interface PositionedEvent {
  event: CalendarEvent;
  /** 0..1440 minutes from the top of the day */
  top: number;
  height: number;
  col: number;
  cols: number;
}

/** Greedy column packing for overlapping timed events of one day. */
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

  let cluster: typeof timed = [];
  let clusterEnd = -1;
  const flush = () => {
    const cols = Math.max(1, ...cluster.map((c) => c.col + 1));
    cluster.forEach((c) => (c.cols = cols));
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

export function rangeLabel(view: CalendarView, anchor: Date): string {
  if (currentLanguage() === 'en') {
    const fmt = (o: Intl.DateTimeFormatOptions, d: Date) => new Intl.DateTimeFormat(intlLocale('en'), o).format(d);
    if (view === 'month') return fmt({ month: 'long', year: 'numeric' }, anchor);
    if (view === 'day') return fmt({ month: 'long', day: 'numeric', year: 'numeric' }, anchor);
    const days = weekDays(anchor);
    const a = days[0]!;
    const b = days[6]!;
    return a.getMonth() === b.getMonth()
      ? `${fmt({ month: 'short', day: 'numeric' }, a)} – ${b.getDate()}, ${a.getFullYear()}`
      : `${fmt({ month: 'short', day: 'numeric' }, a)} – ${fmt({ month: 'short', day: 'numeric' }, b)}, ${b.getFullYear()}`;
  }
  if (view === 'month') return `${anchor.getFullYear()}년 ${anchor.getMonth() + 1}월`;
  if (view === 'day') return `${anchor.getFullYear()}년 ${anchor.getMonth() + 1}월 ${anchor.getDate()}일`;
  const days = weekDays(anchor);
  const a = days[0]!;
  const b = days[6]!;
  return a.getMonth() === b.getMonth()
    ? `${a.getFullYear()}년 ${a.getMonth() + 1}월 ${a.getDate()}일 – ${b.getDate()}일`
    : `${a.getMonth() + 1}월 ${a.getDate()}일 – ${b.getMonth() + 1}월 ${b.getDate()}일`;
}

export function isToday(d: Date, now = new Date()): boolean {
  return isSameDay(d, now);
}

/** A calendar shows when it is synced and not hidden from view. */
export const isCalendarShown = (c: Pick<GoogleCalendar, 'selected' | 'hidden'>) => c.selected && !c.hidden;

/**
 * Events the views show. Hidden calendars show nothing. For a calendar that is not synced, events Google
 * already has are about to be removed by the server and are dropped; Tarry-only events (no `google_event_id`)
 * stay. Events of unknown calendars stay visible.
 */
export function visibleEvents(events: CalendarEvent[], calendars: GoogleCalendar[]): CalendarEvent[] {
  const byId = new Map(calendars.map((c) => [c.calendar_id, c]));
  return events.filter((e) => {
    const c = byId.get(e.calendar_id);
    if (!c) return true;
    if (c.hidden) return false;
    return c.selected || e.google_event_id === null;
  });
}

/** The calendar's own color; null for the primary calendar and for unknown ones (they keep the default look). */
export function eventColor(event: CalendarEvent, calendars: GoogleCalendar[]): string | null {
  return calendars.find((c) => c.calendar_id === event.calendar_id)?.color ?? null;
}

/** Whether Tarry may edit/delete this event (unknown calendar = primary = writable). */
export function isEventWritable(event: CalendarEvent, calendars: GoogleCalendar[]): boolean {
  const c = calendars.find((x) => x.calendar_id === event.calendar_id);
  return c ? isWritableCalendar(c) : true;
}

/** Calendars a new event can go to: writable and synced, plus the person's own calendar even when its sync is off (the event then stays Tarry-only). */
export function writableCalendars(calendars: GoogleCalendar[]): GoogleCalendar[] {
  return calendars.filter((c) => (c.selected || c.is_primary) && isWritableCalendar(c));
}

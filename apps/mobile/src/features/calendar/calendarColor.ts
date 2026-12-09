import { isWritableCalendar, type CalendarEvent, type GoogleCalendar } from '@tarry/shared';

/** A calendar counts as shown in the filter row when it is synced and not hidden from view. */
export const isCalendarShown = (c: Pick<GoogleCalendar, 'selected' | 'hidden'>) => c.selected && !c.hidden;

/**
 * Events that belong on screen. Everything of a `hidden` calendar is out. Of a calendar that is not `selected`
 * (sync off), the events Google already has (`google_event_id` set) are out, because the server is about to delete
 * them (this keeps the UI instant); Tarry-only events (no google id) stay, e.g. those made while the person's own
 * calendar is off. Events of unknown calendars stay.
 */
export function visibleEvents(events: CalendarEvent[], calendars: GoogleCalendar[]): CalendarEvent[] {
  const byId = new Map(calendars.map((c) => [c.calendar_id, c] as const));
  if (calendars.every((c) => c.selected && !c.hidden)) return events;
  return events.filter((e) => {
    const c = byId.get(e.calendar_id);
    if (!c) return true;
    if (c.hidden) return false;
    return c.selected || e.google_event_id === null;
  });
}

/** calendar_id -> '#rrggbb' (null/unknown = the app's primary look). */
export function calendarColorOf(calendars: GoogleCalendar[]): (ev: Pick<CalendarEvent, 'calendar_id'>) => string | null {
  const map = new Map(calendars.map((c) => [c.calendar_id, c.color] as const));
  return (ev) => map.get(ev.calendar_id) ?? null;
}

/** Soft tint of a '#rrggbb' colour for event backgrounds. */
export function tint(hex: string, alpha = 0.18): string {
  const a = Math.round(alpha * 255).toString(16).padStart(2, '0');
  return `${hex}${a}`;
}

export function isReadOnlyCalendar(calendars: GoogleCalendar[], calendarId: string): boolean {
  const c = calendars.find((x) => x.calendar_id === calendarId);
  return c ? !isWritableCalendar(c) : false;
}

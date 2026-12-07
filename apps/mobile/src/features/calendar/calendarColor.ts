import { isWritableCalendar, type CalendarEvent, type GoogleCalendar } from '@tarry/shared';

/** Events of calendars the user has switched off are hidden (the server also drops them; this keeps the UI instant). */
/** A calendar shows when it is synced and not hidden from view. */
export const isCalendarShown = (c: Pick<GoogleCalendar, 'selected' | 'hidden'>) => c.selected && !c.hidden;

export function visibleEvents(events: CalendarEvent[], calendars: GoogleCalendar[]): CalendarEvent[] {
  const hidden = new Set(calendars.filter((c) => !isCalendarShown(c)).map((c) => c.calendar_id));
  return hidden.size === 0 ? events : events.filter((e) => !hidden.has(e.calendar_id));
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

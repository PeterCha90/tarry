import type { CalendarEvent, GoogleCalendar } from '@tarry/shared';
import { visibleEvents } from './calendarColor';

const cal = (calendar_id: string, p: Partial<GoogleCalendar> = {}) => ({ calendar_id, selected: true, hidden: false, ...p }) as GoogleCalendar;
const ev = (id: string, calendar_id: string, google_event_id: string | null) => ({ id, calendar_id, google_event_id }) as CalendarEvent;
const ids = (l: CalendarEvent[]) => l.map((e) => e.id);

describe('visibleEvents', () => {
  const events = [ev('g', 'primary', 'x1'), ev('t', 'primary', null), ev('o', 'other', 'x2'), ev('u', 'unknown', 'x3')];

  it('shows everything when all calendars are synced and shown', () => {
    expect(ids(visibleEvents(events, [cal('primary'), cal('other')]))).toEqual(['g', 't', 'o', 'u']);
  });

  it('a hidden calendar hides all its events, even Tarry-only ones', () => {
    expect(ids(visibleEvents(events, [cal('primary', { hidden: true }), cal('other')]))).toEqual(['o', 'u']);
  });

  it('a deselected calendar hides events with a google id and keeps Tarry-only ones', () => {
    expect(ids(visibleEvents(events, [cal('primary', { selected: false }), cal('other')]))).toEqual(['t', 'o', 'u']);
  });

  it('deselected and hidden hides everything of it', () => {
    expect(ids(visibleEvents(events, [cal('primary', { selected: false, hidden: true }), cal('other')]))).toEqual(['o', 'u']);
  });
});

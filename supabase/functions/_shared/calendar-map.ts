// Pure mapping between Tarry `calendar_events` rows and Google Calendar events.
//
// All-day events: Tarry stores start_at / end_at at 00:00 UTC of the calendar dates, with end_at EXCLUSIVE
// (same as Google/iCal): a single all-day event on 2026-12-06 is 2026-12-06T00:00Z .. 2026-12-07T00:00Z.
// Clients must render all-day events by their UTC calendar date.

import { type GoogleEvent, TARRY_EVENT_PROP } from './google.ts';

export interface EventFields {
  title: string;
  description: string | null;
  location: string | null;
  all_day: boolean;
  start_at: string;
  end_at: string;
}

export interface EventRow extends EventFields {
  id: string;
  user_id: string;
  /** Google calendar the event lives in ('primary' for the account's own calendar) */
  calendar_id: string;
  google_event_id: string | null;
  synced_at: string | null;
  updated_at: string;
}

export const DEFAULT_TITLE = '(제목 없음)';
const DAY_MS = 86_400_000;

const dateOnly = (iso: string): string => new Date(iso).toISOString().slice(0, 10);
const midnightUtc = (date: string): string => `${date}T00:00:00.000Z`;

/** Google event -> Tarry fields. null when the event has no usable time range. */
export function fromGoogle(ev: GoogleEvent): EventFields | null {
  const s = ev.start;
  const e = ev.end ?? ev.start;
  if (!s || !e) return null;
  const title = ev.summary?.trim() ? ev.summary : DEFAULT_TITLE;
  const base = { title, description: ev.description ?? null, location: ev.location ?? null };

  if (s.date) {
    const start = midnightUtc(s.date);
    let end = midnightUtc(e.date ?? s.date);
    if (Date.parse(end) < Date.parse(start)) end = start;
    return { ...base, all_day: true, start_at: start, end_at: end };
  }
  if (s.dateTime) {
    const start = new Date(s.dateTime);
    const end = new Date(e.dateTime ?? s.dateTime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
    return {
      ...base,
      all_day: false,
      start_at: start.toISOString(),
      end_at: (end < start ? start : end).toISOString(),
    };
  }
  return null;
}

/** Tarry row -> Google event body (insert / patch). */
export function toGoogle(row: EventFields & { id: string }): Record<string, unknown> {
  const body: Record<string, unknown> = {
    summary: row.title,
    description: row.description ?? '',
    location: row.location ?? '',
    extendedProperties: { private: { [TARRY_EVENT_PROP]: row.id } },
  };
  if (row.all_day) {
    const startDate = dateOnly(row.start_at);
    let endDate = dateOnly(row.end_at);
    if (endDate <= startDate) endDate = dateOnly(new Date(Date.parse(midnightUtc(startDate)) + DAY_MS).toISOString());
    body.start = { date: startDate };
    body.end = { date: endDate };
  } else {
    body.start = { dateTime: new Date(row.start_at).toISOString() };
    body.end = { dateTime: new Date(row.end_at).toISOString() };
  }
  return body;
}

/** Field equality that ignores representation (ISO formatting, null vs empty text). */
export function sameFields(a: EventFields, b: EventFields): boolean {
  return a.title === b.title &&
    (a.description ?? '') === (b.description ?? '') &&
    (a.location ?? '') === (b.location ?? '') &&
    a.all_day === b.all_day &&
    Date.parse(a.start_at) === Date.parse(b.start_at) &&
    Date.parse(a.end_at) === Date.parse(b.end_at);
}

export function tarryIdOf(ev: GoogleEvent): string | undefined {
  return ev.extendedProperties?.private?.[TARRY_EVENT_PROP];
}

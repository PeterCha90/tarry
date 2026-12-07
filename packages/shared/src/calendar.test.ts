import { describe, expect, it } from 'vitest';
import { allDayDates, allDayRange, occursOnLocalDay, ymdLocal } from './calendar.js';

// all-day rows are stored at 00:00 UTC of their dates with an exclusive end (same as Google)
const birthday = { all_day: true, start_at: '2026-12-03T00:00:00.000Z', end_at: '2026-12-04T00:00:00.000Z' };

describe('allDayRange', () => {
  it('stores a single day as [date 00:00Z, next day 00:00Z)', () => {
    expect(allDayRange('2026-12-03')).toEqual({ start_at: birthday.start_at, end_at: birthday.end_at });
  });
  it('takes an inclusive last date for multi-day events and crosses month ends', () => {
    expect(allDayRange('2026-12-30', '2027-01-02')).toEqual({ start_at: '2026-12-30T00:00:00.000Z', end_at: '2027-01-03T00:00:00.000Z' });
  });
  it('never ends before it starts', () => {
    expect(allDayRange('2026-12-10', '2026-12-08').end_at).toBe('2026-12-11T00:00:00.000Z');
  });
  it('rejects malformed dates', () => {
    expect(() => allDayRange('2026-13-40')).toThrow();
  });
});

describe('allDayDates', () => {
  it('reads the UTC dates back with an inclusive last date', () => {
    expect(allDayDates(birthday)).toEqual({ first: '2026-12-03', last: '2026-12-03' });
    expect(allDayDates({ start_at: '2026-11-30T00:00:00Z', end_at: '2026-12-05T00:00:00Z' })).toEqual({ first: '2026-11-30', last: '2026-12-04' });
  });
  it('treats a zero-length range as one day', () => {
    expect(allDayDates({ start_at: '2026-12-03T00:00:00Z', end_at: '2026-12-03T00:00:00Z' })).toEqual({ first: '2026-12-03', last: '2026-12-03' });
  });
});

describe('occursOnLocalDay', () => {
  const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 15, 0, 0);
  it('puts an all-day event on its own date only, whatever the local time zone', () => {
    expect(occursOnLocalDay(birthday, day(2026, 12, 3))).toBe(true);
    expect(occursOnLocalDay(birthday, day(2026, 12, 4))).toBe(false);
    expect(occursOnLocalDay(birthday, day(2026, 12, 2))).toBe(false);
  });
  it('covers every date of a multi-day all-day event', () => {
    const trip = { all_day: true, ...allDayRange('2026-11-30', '2026-12-04') };
    expect([29, 30].map((d) => occursOnLocalDay(trip, day(2026, 11, d)))).toEqual([false, true]);
    expect([1, 4, 5].map((d) => occursOnLocalDay(trip, day(2026, 12, d)))).toEqual([true, true, false]);
  });
  it('uses local-day overlap for timed events', () => {
    const start = new Date(2026, 11, 7, 23, 30);
    const ev = { all_day: false, start_at: start.toISOString(), end_at: new Date(start.getTime() + 3_600_000).toISOString() };
    expect(occursOnLocalDay(ev, day(2026, 12, 7))).toBe(true);
    expect(occursOnLocalDay(ev, day(2026, 12, 8))).toBe(true);
    expect(occursOnLocalDay(ev, day(2026, 12, 9))).toBe(false);
    const point = { all_day: false, start_at: start.toISOString(), end_at: start.toISOString() };
    expect(occursOnLocalDay(point, day(2026, 12, 7))).toBe(true);
  });
});

describe('ymdLocal', () => {
  it('formats the local calendar date', () => {
    expect(ymdLocal(new Date(2026, 0, 5, 0, 30))).toBe('2026-01-05');
  });
});

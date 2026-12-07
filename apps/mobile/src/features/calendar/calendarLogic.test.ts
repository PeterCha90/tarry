import type { CalendarEvent } from '@tarry/shared';
import { allDayByDay, hourLabel, initialScrollY, layoutDay, nowOffset, shiftCursor, weekDays, weekRangeLabel } from './calendarLogic';

function ev(id: string, start: Date, end: Date, allDay = false): CalendarEvent {
  return { id, title: id, start_at: start.toISOString(), end_at: end.toISOString(), all_day: allDay } as CalendarEvent;
}
const at = (day: Date, h: number, m = 0) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
const DAY = new Date(2026, 4, 6); // Wed 2026-05-06

describe('week layout', () => {
  it('positions a timed event by minutes from midnight', () => {
    const [p] = layoutDay([ev('a', at(DAY, 9, 30), at(DAY, 11))], DAY);
    expect(p).toMatchObject({ top: 570, height: 90, col: 0, cols: 1 });
  });

  it('gives zero-length events the minimum height', () => {
    const [p] = layoutDay([ev('a', at(DAY, 9), at(DAY, 9))], DAY);
    expect(p!.height).toBe(24);
  });

  it('puts overlapping events in side-by-side columns', () => {
    const out = layoutDay([ev('a', at(DAY, 9), at(DAY, 11)), ev('b', at(DAY, 10), at(DAY, 12)), ev('c', at(DAY, 13), at(DAY, 14))], DAY);
    const by = Object.fromEntries(out.map((p) => [p.event.id, p]));
    expect([by.a!.col, by.b!.col]).toEqual([0, 1]);
    expect(by.a!.cols).toBe(2);
    expect(by.b!.cols).toBe(2);
    expect(by.c).toMatchObject({ col: 0, cols: 1 });
  });

  it('clips events that cross midnight to the visible day', () => {
    const e = ev('n', at(DAY, 22), at(new Date(2026, 4, 7), 2));
    expect(layoutDay([e], DAY)[0]).toMatchObject({ top: 1320, height: 120 });
    expect(layoutDay([e], new Date(2026, 4, 7))[0]).toMatchObject({ top: 0, height: 120 });
  });

  it('keeps all-day events out of the timed grid and groups them per day', () => {
    // all-day rows are stored at 00:00 UTC of their dates, end exclusive (here 05-06 and 05-07)
    const e = { id: 'ad', title: 'ad', all_day: true, start_at: '2026-05-06T00:00:00.000Z', end_at: '2026-05-08T00:00:00.000Z' } as CalendarEvent;
    expect(layoutDay([e], DAY)).toEqual([]);
    const days = weekDays(DAY);
    const rows = allDayByDay([e], days);
    expect(rows.map((r) => r.length)).toEqual([0, 0, 0, 1, 1, 0, 0]);
  });

  it('shows a one-day all-day event on that date only, in any time zone', () => {
    const e = { id: 'b', title: 'b', all_day: true, start_at: '2026-05-06T00:00:00.000Z', end_at: '2026-05-07T00:00:00.000Z' } as CalendarEvent;
    expect(allDayByDay([e], weekDays(DAY)).map((r) => r.length)).toEqual([0, 0, 0, 1, 0, 0, 0]);
  });
});

describe('week navigation and labels', () => {
  it('lists Sunday..Saturday and steps by 7 days', () => {
    const days = weekDays(DAY);
    expect(days[0]!.getDay()).toBe(0);
    expect(days[6]!.getDate()).toBe(9);
    const next = shiftCursor(DAY, 'week', 1);
    expect(next.getDate()).toBe(13);
    expect(shiftCursor(next, 'week', -1).getTime()).toBe(DAY.getTime());
  });

  it('labels same-month and cross-month ranges', () => {
    expect(weekRangeLabel(DAY)).toBe('2026년 5월 3일 – 9일');
    expect(weekRangeLabel(new Date(2026, 4, 28))).toBe('2026년 5월 24일 – 30일');
    expect(weekRangeLabel(new Date(2026, 5, 1))).toBe('5월 31일 – 6월 6일');
  });

  it('formats hour labels like PC', () => {
    expect([0, 7, 12, 15].map(hourLabel)).toEqual(['', '오전 7시', '오후 12시', '오후 3시']);
  });

  it('computes the now-line offset and initial scroll', () => {
    expect(nowOffset(at(DAY, 10, 30), 48)).toBe(504);
    expect(initialScrollY(at(DAY, 10, 30), true, 48, 400)).toBe((10.5 - 1.5) * 48);
    expect(initialScrollY(at(DAY, 10), false, 48, 400)).toBe(7.5 * 48);
    expect(initialScrollY(at(DAY, 23), true, 48, 400)).toBe(24 * 48 - 400); // clamped
    expect(initialScrollY(at(DAY, 0), true, 48, 400)).toBe(0);
  });
});

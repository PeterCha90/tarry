import type { CalendarEvent } from '@tarry/shared';
import { PAGE_DAYS, STRIP_DAYS, allDayByDay, clampStripIndex, dayAtIndex, hourLabel, indexAtOffset, initialScrollY, layoutDay, nowOffset, pageIndex, rangeLabel, shiftCursor, stripIndexOf, stripStart, visibleDays, weekDays, weekRangeLabel } from './calendarLogic';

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

describe('4-day sliding strip', () => {
  const start = stripStart(DAY); // Sunday 8 weeks before the week of DAY

  it('starts on a Sunday, 8 weeks before the cursor week, and spans whole weeks', () => {
    expect(start.getDay()).toBe(0);
    expect(stripIndexOf(start, new Date(2026, 4, 3))).toBe(56);
    expect(STRIP_DAYS % 7).toBe(0);
    expect(PAGE_DAYS).toBe(4);
  });

  it('maps day <-> index (DST-safe) and clamps so a full page stays inside the strip', () => {
    const d = new Date(2026, 6, 15, 18, 30);
    expect(dayAtIndex(start, stripIndexOf(start, d)).getDate()).toBe(15);
    expect(dayAtIndex(start, 0).getTime()).toBe(start.getTime());
    expect(clampStripIndex(-3)).toBe(0);
    expect(clampStripIndex(STRIP_DAYS + 20)).toBe(STRIP_DAYS - PAGE_DAYS);
    expect(stripIndexOf(start, new Date(2020, 0, 1))).toBe(0);
  });

  it('derives the first visible index from the scroll offset (snap to nearest day)', () => {
    expect(indexAtOffset(0, 90)).toBe(0);
    expect(indexAtOffset(44, 90)).toBe(0);
    expect(indexAtOffset(46, 90)).toBe(1);
    expect(indexAtOffset(-20, 90)).toBe(0);
    expect(indexAtOffset(10_000_000, 90)).toBe(STRIP_DAYS - PAGE_DAYS);
    expect(indexAtOffset(100, 0)).toBe(0);
  });

  it('lists the 4 visible days, crossing week and month boundaries', () => {
    const i = stripIndexOf(start, new Date(2026, 4, 8)); // Fri 05-08 -> Fri, Sat, Sun(next week), Mon
    expect(visibleDays(start, i).map((d) => d.getDate())).toEqual([8, 9, 10, 11]);
    const j = stripIndexOf(start, new Date(2026, 4, 30));
    expect(visibleDays(start, j).map((d) => `${d.getMonth() + 1}/${d.getDate()}`)).toEqual(['5/30', '5/31', '6/1', '6/2']);
  });

  it('labels the visible range', () => {
    expect(rangeLabel(new Date(2026, 11, 7), PAGE_DAYS)).toBe('2026년 12월 7일 – 10일');
    expect(rangeLabel(new Date(2026, 4, 30), PAGE_DAYS)).toBe('5월 30일 – 6월 2일');
    expect(rangeLabel(new Date(2026, 4, 3), 7)).toBe(weekRangeLabel(DAY));
  });

  it('pages by 4 days without leaving the strip', () => {
    expect(pageIndex(10, 1)).toBe(14);
    expect(pageIndex(10, -1)).toBe(6);
    expect(pageIndex(1, -1)).toBe(0);
    expect(pageIndex(STRIP_DAYS - PAGE_DAYS - 1, 1)).toBe(STRIP_DAYS - PAGE_DAYS);
  });

  it('today scrolls so today is the first visible column', () => {
    const today = new Date(2026, 4, 6, 15);
    const s = stripStart(today);
    expect(dayAtIndex(s, stripIndexOf(s, today)).getDate()).toBe(6);
  });
});

describe('UI-thread helpers', () => {
  // WeekTimeGrid's useAnimatedScrollHandler calls these on the UI runtime. Without the
  // 'worklet' directive the Release app aborts on the first scroll (jest mocks hide it).
  it('are worklets', () => {
    const { readFileSync } = jest.requireActual<typeof import('fs')>('fs');
    const src: string = readFileSync(require.resolve('./calendarLogic'), 'utf8');
    for (const name of ['indexAtOffset', 'clampStripIndex']) {
      const body = src.split(`export function ${name}(`)[1]?.split('\n}')[0] ?? '';
      expect({ name, worklet: /^\s*['"]worklet['"];/m.test(body) }).toEqual({ name, worklet: true });
    }
  });
});

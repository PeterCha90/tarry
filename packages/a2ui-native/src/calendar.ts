/** Month grid helpers shared by MiniCalendar, AgendaView and the date picker sheet. */
import { addDays, parseIsoDate, startOfDay } from './format.js';

export interface MonthCell {
  date: Date;
  /** false for the leading / trailing days of neighbouring months. */
  inMonth: boolean;
}

/** Weeks (Sunday first) covering `month` (0-based). Always whole weeks. */
export function monthGrid(year: number, month: number): MonthCell[][] {
  const first = new Date(year, month, 1);
  const start = addDays(first, -first.getDay());
  const last = new Date(year, month + 1, 0);
  const weeks: MonthCell[][] = [];
  let cursor = start;
  while (cursor <= last || weeks.length === 0) {
    const week: MonthCell[] = [];
    for (let i = 0; i < 7; i++) {
      week.push({ date: cursor, inMonth: cursor.getMonth() === month });
      cursor = addDays(cursor, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/** `YYYY-MM` -> {year, month(0-based)} or null. */
export function parseMonth(s: string): { year: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  if (!m) return null;
  const month = Number(m[2]) - 1;
  if (month < 0 || month > 11) return null;
  return { year: Number(m[1]), month };
}

/** Set of local `YYYY-MM-DD` strings that fall on the same day as `d`. */
export function dayKey(d: Date): string {
  const s = startOfDay(d);
  return `${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, '0')}-${String(s.getDate()).padStart(2, '0')}`;
}

export { parseIsoDate };

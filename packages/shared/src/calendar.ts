// The one all-day rule, shared by every app and the agent runtime (the server side lives in
// supabase/functions/_shared/calendar-map.ts):
//   an all-day event is stored at 00:00 UTC of its first date, and its end is 00:00 UTC of the day AFTER
//   its last date (exclusive, like Google). It belongs to calendar DATES, not instants, so clients must
//   never place it with local-time arithmetic: in Korea (UTC+9) that shows it on two days, and a local
//   midnight start (= 15:00 UTC the day before) sends it to Google one day early.

const DAY_MS = 86_400_000;
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

function utcMidnight(ymd: string): number {
  const m = YMD.exec(ymd);
  if (!m) throw new Error(`not a YYYY-MM-DD date: ${ymd}`);
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // Date.UTC rolls 2026-13-40 over silently: insist the date reads back the same
  if (new Date(ms).toISOString().slice(0, 10) !== ymd) throw new Error(`not a real date: ${ymd}`);
  return ms;
}

const utcYmd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Local calendar date of `d` as YYYY-MM-DD. */
export function ymdLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Stored range of an all-day event from its first and (inclusive) last date. */
export function allDayRange(firstYmd: string, lastYmd: string = firstYmd): { start_at: string; end_at: string } {
  const start = utcMidnight(firstYmd);
  const last = Math.max(start, utcMidnight(lastYmd));
  return { start_at: new Date(start).toISOString(), end_at: new Date(last + DAY_MS).toISOString() };
}

/** First and (inclusive) last date of a stored all-day event. */
export function allDayDates(ev: { start_at: string; end_at: string }): { first: string; last: string } {
  const start = Date.parse(ev.start_at);
  const endExclusive = Math.max(Date.parse(ev.end_at), start + DAY_MS);
  return { first: utcYmd(start), last: utcYmd(endExclusive - DAY_MS) };
}

/** Does the event show on the local calendar day that contains `day`? */
export function occursOnLocalDay(ev: { all_day: boolean; start_at: string; end_at: string }, day: Date): boolean {
  if (ev.all_day) {
    const { first, last } = allDayDates(ev);
    const ymd = ymdLocal(day);
    return first <= ymd && ymd <= last;
  }
  const s = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const e = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
  const es = Date.parse(ev.start_at);
  const ee = Math.max(Date.parse(ev.end_at), es + 1);   // zero-length events still show on their day
  return es < e && ee > s;
}

import type { Language } from '@tarry/shared';

/** Date helpers for tool arguments (engines often send local times without an offset). */

export function systemTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/** Offset (ms) of `tz` from UTC at the given instant. */
export function tzOffsetMs(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

const HAS_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/;

/**
 * Normalise a model-provided date/time to a UTC ISO string.
 * Strings without an offset are interpreted in `tz`. Returns null when unparseable.
 */
export function normalizeDateTime(input: string, tz: string): string | null {
  const s = input.trim();
  if (HAS_OFFSET.test(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }
  const m = LOCAL.exec(s);
  if (!m) return null;
  const [y, mo, d, h, mi, sec] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const guess = Date.UTC(y, mo - 1, d, h, mi, sec);
  if (Number.isNaN(guess)) return null;
  let utc = guess - tzOffsetMs(new Date(guess), tz);
  utc = guess - tzOffsetMs(new Date(utc), tz); // second pass handles DST edges
  return new Date(utc).toISOString();
}

/** Calendar date (YYYY-MM-DD) of an instant in time zone `tz`. */
export function ymdInTz(iso: string, tz: string): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

/** "2026년 12월 5일 토요일 14:30 (Asia/Seoul, UTC+09:00)" line for the engine system prompt. */
export function describeNow(now: Date, tz: string, lang: Language = 'ko'): string {
  const fmt = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'ko-KR', { timeZone: tz, dateStyle: 'full', timeStyle: 'short', hourCycle: 'h23' });
  const off = tzOffsetMs(now, tz) / 60000;
  const sign = off >= 0 ? '+' : '-';
  const abs = Math.abs(off);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${fmt.format(now)} (${tz}, UTC${sign}${hh}:${mm})`;
}

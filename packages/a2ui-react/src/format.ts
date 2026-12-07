import { useEffect, useState } from 'react';
import { dictionaries, intlLocale, type Language } from './i18n.js';

export function parseDate(value: string | number | Date | null | undefined): Date | undefined {
  if (value === null || value === undefined) return undefined;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function formatDate(d: Date, lang: Language = 'ko'): string {
  return d.toLocaleDateString(intlLocale(lang), { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
}

export function formatShortDate(d: Date, lang: Language = 'ko'): string {
  return d.toLocaleDateString(intlLocale(lang), { month: 'long', day: 'numeric', weekday: 'short' });
}

export function formatTime(d: Date, lang: Language = 'ko'): string {
  return d.toLocaleTimeString(intlLocale(lang), { hour: 'numeric', minute: '2-digit', hour12: true });
}

export function formatDateTime(d: Date, lang: Language = 'ko'): string {
  return `${formatShortDate(d, lang)} ${formatTime(d, lang)}`;
}

const RTF: Record<Language, Intl.RelativeTimeFormat> = {
  ko: new Intl.RelativeTimeFormat('ko-KR', { numeric: 'auto' }),
  en: new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' }),
};

/** "3분 전", "내일", "2시간 후". */
export function formatRelative(d: Date, now: number, lang: Language = 'ko'): string {
  const rtf = RTF[lang];
  const diffSec = Math.round((d.getTime() - now) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 45) return dictionaries[lang].justNow;
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diffSec / 86400), 'day');
  if (abs < 86400 * 365) return rtf.format(Math.round(diffSec / (86400 * 30)), 'month');
  return rtf.format(Math.round(diffSec / (86400 * 365)), 'year');
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function formatNumber(n: number, unit?: string, lang: Language = 'ko'): string {
  const s = n.toLocaleString(intlLocale(lang), { maximumFractionDigits: 2 });
  return unit ? `${s}${unit}` : s;
}

/** Local `YYYY-MM-DD` (not UTC). */
export function toDateKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

/** Re-renders every `intervalMs` and returns the current time. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Pure data shaping for charts (no React). */
import { addDays, parseDate, startOfDay, toDateKey } from '../format.js';

export type Row = Record<string, unknown>;

export function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Copy rows with the given keys coerced to numbers (`null` when not numeric), so charts skip bad cells. */
export function numericRows(rows: readonly Row[], numericKeys: readonly string[]): Row[] {
  return rows.map((r) => {
    const out: Row = { ...r };
    for (const k of numericKeys) out[k] = toNumber(r[k]);
    return out;
  });
}

export const PIE_MAX_SLICES = 6;
export const OTHER_LABEL = '기타';

export interface Slice {
  name: string;
  value: number;
}

/** At most 6 slices: the 5 largest plus "기타" for the rest. Non-positive and non-numeric values are dropped. */
export function pieSlices(rows: readonly Row[], labelKey: string, valueKey: string, otherLabel: string = OTHER_LABEL): Slice[] {
  const slices: Slice[] = [];
  for (const r of rows) {
    const value = toNumber(r[valueKey]);
    if (value === null || value <= 0) continue;
    slices.push({ name: String(r[labelKey] ?? ''), value });
  }
  if (slices.length <= PIE_MAX_SLICES) return slices;
  const sorted = [...slices].sort((a, b) => b.value - a.value);
  const head = sorted.slice(0, PIE_MAX_SLICES - 1);
  const rest = sorted.slice(PIE_MAX_SLICES - 1).reduce((s, x) => s + x.value, 0);
  return [...head, { name: otherLabel, value: rest }];
}

export interface Bin {
  label: string;
  from: number;
  to: number;
  count: number;
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ''));

/** Equal-width histogram. The last bin includes its upper edge. */
export function histogramBins(rows: readonly Row[], valueKey: string, bins = 10): Bin[] {
  const values = rows.map((r) => toNumber(r[valueKey])).filter((v): v is number => v !== null);
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const n = Math.min(30, Math.max(5, Math.round(bins)));
  if (min === max) return [{ label: fmt(min), from: min, to: max, count: values.length }];
  const width = (max - min) / n;
  const out: Bin[] = Array.from({ length: n }, (_, i) => {
    const from = min + i * width;
    const to = i === n - 1 ? max : min + (i + 1) * width;
    return { label: `${fmt(from)}–${fmt(to)}`, from, to, count: 0 };
  });
  for (const v of values) {
    const idx = Math.min(n - 1, Math.floor((v - min) / width));
    (out[idx] as Bin).count++;
  }
  return out;
}

export interface HeatCell {
  key: string;
  date: Date;
  value: number;
  /** Column (week) and row (weekday, 0 = Sunday) in the grid. */
  col: number;
  row: number;
}

export const HEATMAP_DAYS = { week: 7, month: 30, year: 365 } as const;

/**
 * Sums `valueKey` per day (rows keyed by `dateKey`) and lays the last N days (ending at the latest
 * date in the data, or `today`) out as week columns x weekday rows, Sunday first.
 */
export function heatmapCells(
  rows: readonly Row[],
  dateKey: string,
  valueKey: string,
  range: keyof typeof HEATMAP_DAYS,
  today: Date = new Date(),
): { cells: HeatCell[]; max: number; weeks: number } {
  const sums = new Map<string, number>();
  let latest: Date | undefined;
  for (const r of rows) {
    const d = parseDate(typeof r[dateKey] === 'string' || typeof r[dateKey] === 'number' ? (r[dateKey] as string | number) : undefined);
    const v = toNumber(r[valueKey]);
    if (!d || v === null) continue;
    const day = startOfDay(d);
    const k = toDateKey(day);
    sums.set(k, (sums.get(k) ?? 0) + v);
    if (!latest || day > latest) latest = day;
  }
  const end = startOfDay(latest ?? today);
  const days = HEATMAP_DAYS[range];
  const start = addDays(end, -(days - 1));
  const cells: HeatCell[] = [];
  let max = 0;
  const offset = start.getDay();
  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    const key = toDateKey(date);
    const value = sums.get(key) ?? 0;
    max = Math.max(max, value);
    cells.push({ key, date, value, col: Math.floor((i + offset) / 7), row: (i + offset) % 7 });
  }
  const weeks = cells.length ? (cells[cells.length - 1] as HeatCell).col + 1 : 0;
  return { cells, max, weeks };
}

export interface TimelineItem {
  label: string;
  start: number;
  end: number;
  group?: string | undefined;
}

/** Parses items, drops unparsable or reversed ones, and returns the overall span. */
export function timelineSpan(items: ReadonlyArray<{ label: string; start: string; end: string; group?: string | undefined }>): {
  items: TimelineItem[];
  min: number;
  max: number;
} {
  const out: TimelineItem[] = [];
  for (const it of items) {
    const s = parseDate(it.start)?.getTime();
    const e = parseDate(it.end)?.getTime();
    if (s === undefined || e === undefined || e < s) continue;
    out.push({ label: it.label, start: s, end: e, group: it.group });
  }
  if (out.length === 0) return { items: out, min: 0, max: 0 };
  return { items: out, min: Math.min(...out.map((i) => i.start)), max: Math.max(...out.map((i) => i.end)) };
}

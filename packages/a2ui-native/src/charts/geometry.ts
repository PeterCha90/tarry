/** Pure chart math (no React, no SVG elements): scales, paths, binning, colors. */
import {
  categoricalColor,
  divergingFor,
  sequentialFor,
  sequentialRamp,
  type ChartPaletteKind,
  type ThemeName,
} from '@tarry/shared/tokens';

export interface Point {
  x: number;
  y: number;
}

/** Finite number or null. Strings like "1,200" are accepted. */
export function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export interface Scale {
  min: number;
  max: number;
  ticks: number[];
}

/** "Nice" axis: rounds the domain outwards to 1/2/5 x 10^n steps. */
export function niceScale(minIn: number, maxIn: number, tickCount = 4): Scale {
  let min = minIn;
  let max = maxIn;
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    min = 0;
    max = 1;
  }
  if (min === max) {
    if (min === 0) max = 1;
    else if (min > 0) min = 0;
    else max = 0;
  }
  const rawStep = (max - min) / Math.max(1, tickCount);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 1);
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(decimals)));
  return { min: lo, max: hi, ticks };
}

/** Linear map [d0,d1] -> [r0,r1]. */
export function linear(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0;
  return (v) => (span === 0 ? (r0 + r1) / 2 : r0 + ((v - d0) / span) * (r1 - r0));
}

const f = (n: number) => Math.round(n * 100) / 100;

export function linePath(points: readonly Point[], smooth = false): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const p = points[0] as Point;
    return `M${f(p.x)} ${f(p.y)}`;
  }
  if (!smooth || points.length < 3) {
    return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${f(p.x)} ${f(p.y)}`).join(' ');
  }
  // monotone cubic (Fritsch-Carlson): smooth without overshooting the data
  const n = points.length;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = points[i] as Point;
    const b = points[i + 1] as Point;
    dx.push(b.x - a.x);
    slope.push(b.x === a.x ? 0 : (b.y - a.y) / (b.x - a.x));
  }
  const m: number[] = [slope[0] as number];
  for (let i = 1; i < n - 1; i++) {
    const s0 = slope[i - 1] as number;
    const s1 = slope[i] as number;
    m.push(s0 * s1 <= 0 ? 0 : (s0 + s1) / 2);
  }
  m.push(slope[n - 2] as number);
  for (let i = 0; i < n - 1; i++) {
    const s = slope[i] as number;
    if (s === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = (m[i] as number) / s;
    const b = (m[i + 1] as number) / s;
    const h = Math.hypot(a, b);
    if (h > 3) {
      const t = 3 / h;
      m[i] = t * a * s;
      m[i + 1] = t * b * s;
    }
  }
  let d = `M${f((points[0] as Point).x)} ${f((points[0] as Point).y)}`;
  for (let i = 0; i < n - 1; i++) {
    const a = points[i] as Point;
    const b = points[i + 1] as Point;
    const h = (dx[i] as number) / 3;
    d += ` C${f(a.x + h)} ${f(a.y + h * (m[i] as number))} ${f(b.x - h)} ${f(b.y - h * (m[i + 1] as number))} ${f(b.x)} ${f(b.y)}`;
  }
  return d;
}

/** Closed area between `top` and `bottom` (same x positions, left to right). */
export function areaPath(top: readonly Point[], bottom: readonly Point[], smooth = false): string {
  if (top.length === 0) return '';
  const topPath = linePath(top, smooth);
  const rev = [...bottom].reverse();
  const botPath = linePath(rev, smooth).replace(/^M/, 'L');
  return `${topPath} ${botPath} Z`;
}

/** Pie / donut slice. Angles in radians, 0 = 12 o'clock, clockwise. */
export function arcPath(cx: number, cy: number, rOuter: number, rInner: number, a0: number, a1: number): string {
  const sweep = Math.min(a1 - a0, Math.PI * 2 - 0.0001);
  const end = a0 + sweep;
  const p = (r: number, a: number) => `${f(cx + r * Math.sin(a))} ${f(cy - r * Math.cos(a))}`;
  const large = sweep > Math.PI ? 1 : 0;
  if (rInner <= 0) {
    return `M${f(cx)} ${f(cy)} L${p(rOuter, a0)} A${f(rOuter)} ${f(rOuter)} 0 ${large} 1 ${p(rOuter, end)} Z`;
  }
  return `M${p(rOuter, a0)} A${f(rOuter)} ${f(rOuter)} 0 ${large} 1 ${p(rOuter, end)} L${p(rInner, end)} A${f(rInner)} ${f(rInner)} 0 ${large} 0 ${p(rInner, a0)} Z`;
}

export interface Slice {
  label: string;
  value: number;
}

/** Max `max` slices; the rest are summed into "기타". Non-positive values are dropped. */
export function groupSlices(items: readonly Slice[], max = 6, otherLabel = '기타'): Slice[] {
  const positive = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  if (positive.length <= max) return positive;
  const head = positive.slice(0, max - 1);
  const rest = positive.slice(max - 1).reduce((sum, i) => sum + i.value, 0);
  return [...head, { label: otherLabel, value: rest }];
}

export interface Bin {
  start: number;
  end: number;
  count: number;
}

export function histogramBins(values: readonly number[], binCount: number): Bin[] {
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) return [{ start: min, end: max, count: values.length }];
  const width = (max - min) / binCount;
  const bins: Bin[] = Array.from({ length: binCount }, (_, i) => ({ start: min + i * width, end: min + (i + 1) * width, count: 0 }));
  for (const v of values) {
    const idx = Math.min(binCount - 1, Math.floor((v - min) / width));
    (bins[idx] as Bin).count++;
  }
  return bins;
}

/** Indices (always including first and last) so labels are at least `minPx` apart. */
export function thinIndices(count: number, widthPx: number, minPx: number): number[] {
  if (count <= 0) return [];
  const maxLabels = Math.max(2, Math.floor(widthPx / minPx));
  if (count <= maxLabels) return Array.from({ length: count }, (_, i) => i);
  const stride = Math.ceil((count - 1) / (maxLabels - 1));
  const out: number[] = [];
  for (let i = 0; i < count; i += stride) out.push(i);
  if (out[out.length - 1] !== count - 1) {
    // drop a label that would collide with the last one
    if (count - 1 - (out[out.length - 1] as number) < stride / 2) out.pop();
    out.push(count - 1);
  }
  return out;
}

/** One color per series/slice according to `palette` (GUI-7). Agents never pick colors. */
export function seriesColors(n: number, palette: ChartPaletteKind | undefined, theme: ThemeName): string[] {
  const kind = palette ?? 'categorical';
  if (kind === 'sequential') {
    const ramp = sequentialRamp(0, theme);
    if (n === 1) return [ramp[3] as string];
    if (n <= ramp.length) {
      // evenly spread over the ramp, light -> dark (dark -> light in dark mode is already in the ramp order)
      return Array.from({ length: n }, (_, i) => ramp[Math.round((i / (n - 1)) * (ramp.length - 1))] as string);
    }
  }
  if (kind === 'diverging') {
    const d = divergingFor(theme);
    const picks = [d[6], d[0], d[5], d[1], d[4], d[2]] as string[];
    if (n <= picks.length) return picks.slice(0, n);
  }
  return Array.from({ length: n }, (_, i) => categoricalColor(i, theme));
}

/** Color for a heatmap / intensity cell. `t` in [0,1]. */
export function intensityColor(t: number, palette: ChartPaletteKind | undefined, theme: ThemeName): string {
  const clamped = Math.min(1, Math.max(0, t));
  if (palette === 'diverging') {
    const d = divergingFor(theme);
    return d[Math.min(d.length - 1, Math.floor(clamped * d.length))] as string;
  }
  const ramp = palette === 'categorical' || palette === undefined ? sequentialFor(theme).orange : sequentialRamp(0, theme);
  return ramp[Math.min(ramp.length - 1, Math.floor(clamped * ramp.length))] as string;
}

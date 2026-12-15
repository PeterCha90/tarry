import { memo, useMemo, useRef, useState } from 'react';
import { Svg, Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { radius as radiusTokens } from '@tarry/shared/tokens';
import { formatCompact, formatWithUnit } from '../format.js';
import { useI18n } from '../i18n.js';
import { sans, useTheme, type Theme } from '../theme.js';
import type { NodeProps } from '../types.js';
import { ChartFrame, useRows, type Row } from './frame.js';
import {
  areaPath,
  histogramBins,
  linear,
  linePath,
  niceScale,
  seriesColors,
  thinIndices,
  toNumber,
  type Point,
  type Scale,
} from './geometry.js';

const FONT = 10;
const BAND_FILL = 0.7;

/** `2026-12-05` / `2026-12-05T09:00:00Z` -> "12/5"; anything else is shown as-is. */
export function xLabelOf(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  const m = /^\d{4}-(\d{2})-(\d{2})(?:T|$)/.exec(s);
  return m ? `${Number(m[1])}/${Number(m[2])}` : s;
}

interface Plot {
  left: number;
  top: number;
  right: number;
  bottom: number;
  w: number;
  h: number;
}

function makePlot(width: number, height: number, tickLabels: readonly string[], opts?: { left?: number; bottom?: number }): Plot {
  const widest = tickLabels.reduce((m, l) => Math.max(m, l.length), 1);
  const left = opts?.left ?? Math.min(64, widest * 6 + 10);
  const top = 8;
  const right = width - 8;
  const bottom = height - (opts?.bottom ?? 22);
  return { left, top, right, bottom, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
}

function YGrid({ plot, scale, y, theme, unit }: { plot: Plot; scale: Scale; y: (v: number) => number; theme: Theme; unit?: string | undefined }) {
  const { lang } = useI18n();
  return (
    <G>
      {scale.ticks.map((tick) => (
        <G key={tick}>
          <Line x1={plot.left} x2={plot.right} y1={y(tick)} y2={y(tick)} stroke={tick === 0 ? theme.colors.borderStrong : theme.colors.border} strokeWidth={1} />
          <SvgText fontFamily={sans.regular} x={plot.left - 6} y={y(tick) + 3.5} fontSize={FONT} fill={theme.colors.textMuted} textAnchor="end">
            {formatCompact(tick, lang) + (unit && unit.length <= 1 ? unit : '')}
          </SvgText>
        </G>
      ))}
    </G>
  );
}

function XLabels({ labels, xs, plot, theme, minPx = 48 }: { labels: readonly string[]; xs: readonly number[]; plot: Plot; theme: Theme; minPx?: number }) {
  const idx = thinIndices(labels.length, plot.w, minPx);
  return (
    <G>
      {idx.map((i) => (
        <SvgText fontFamily={sans.regular} key={i} x={xs[i] as number} y={plot.bottom + 14} fontSize={FONT} fill={theme.colors.textMuted} textAnchor="middle">
          {truncate(labels[i] as string, 8)}
        </SvgText>
      ))}
    </G>
  );
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function legendFor(series: readonly { key: string; label: string }[], colors: readonly string[]) {
  return series.length > 1 ? series.map((sr, i) => ({ label: sr.label, color: colors[i] as string })) : undefined;
}

function nearestIndex(x: number, xs: readonly number[]): number {
  let best = 0;
  let bestD = Infinity;
  xs.forEach((px, i) => {
    const d = Math.abs(px - x);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

function valueRange(values: readonly (number | null)[][], includeZero: boolean): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const s of values) for (const v of s) if (v !== null) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min)) return [0, 1];
  if (includeZero) {
    min = Math.min(min, 0);
    max = Math.max(max, 0);
  }
  return [min, max];
}

/** Split a series into runs without gaps (null values break the line). */
function runs(points: readonly (Point | null)[]): Point[][] {
  const out: Point[][] = [];
  let cur: Point[] = [];
  for (const p of points) {
    if (p) cur.push(p);
    else if (cur.length) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

function seriesValues(rows: readonly Row[], series: readonly { key: string }[]): (number | null)[][] {
  return series.map((sr) => rows.map((r) => toNumber(r[sr.key])));
}

function readoutFor(rows: readonly Row[], x: string, i: number | null, series: readonly { key: string; label: string }[], unit: string | undefined): string | undefined {
  if (i === null || !rows[i]) return undefined;
  const parts = series.map((sr) => {
    const v = toNumber((rows[i] as Row)[sr.key]);
    return `${sr.label} ${v === null ? '-' : formatWithUnit(v, unit)}`;
  });
  return `${xLabelOf((rows[i] as Row)[x])}: ${parts.join(' · ')}`;
}

// ---------------------------------------------------------------------------
// Line / Area
// ---------------------------------------------------------------------------

function LineAreaChart({ c, area }: { c: NodeProps<'LineChart'>['c'] | NodeProps<'AreaChart'>['c']; area: boolean }) {
  const { lang } = useI18n();
  const t = useTheme();
  const rows = useRows(c.data);
  const [sel, setSel] = useState<number | null>(null);
  const xsRef = useRef<number[] | null>(null);
  const colors = useMemo(() => seriesColors(c.series.length, c.palette, t.name), [c.series.length, c.palette, t.name]);
  const values = useMemo(() => seriesValues(rows, c.series), [rows, c.series]);
  const stacked = area && 'stacked' in c && c.stacked === true;
  const smooth = 'curve' in c && c.curve === 'smooth';

  // stacked area: cumulative sums per x (null counts as 0)
  const stackTops = useMemo(() => {
    if (!stacked) return null;
    const acc = rows.map(() => 0);
    return values.map((s) => s.map((v, i) => (acc[i] = (acc[i] as number) + (v ?? 0))));
  }, [stacked, values, rows]);

  const [lo, hi] = stackTops ? valueRange(stackTops, true) : valueRange(values, area);
  const scale = useMemo(() => niceScale(lo, hi, 4), [lo, hi]);
  const labels = useMemo(() => rows.map((r) => xLabelOf(r[c.x])), [rows, c.x]);
  const n = rows.length;

  return (
    <ChartFrame
      title={c.title}
      summary={c.summary}
      heightToken={c.height}
      legend={legendFor(c.series, colors)}
      readout={readoutFor(rows, c.x, sel, c.series, c.unit)}
      onTap={n > 0 ? (x) => setSel(xsRef.current ? nearestIndex(x, xsRef.current) : null) : undefined}
    >
      {({ width, height }) => {
        const plot = makePlot(width, height, scale.ticks.map((v) => formatCompact(v, lang)));
        const y = linear(scale.min, scale.max, plot.bottom, plot.top);
        const xs = rows.map((_, i) => (n === 1 ? plot.left + plot.w / 2 : plot.left + (i / (n - 1)) * plot.w));
        xsRef.current = xs;
        const baseY = y(Math.max(scale.min, Math.min(0, scale.max)));
        return (
          <Svg width={width} height={height}>
            <YGrid plot={plot} scale={scale} y={y} theme={t} unit={c.unit} />
            <XLabels labels={labels} xs={xs} plot={plot} theme={t} />
            {c.series.map((sr, si) => {
              const color = colors[si] as string;
              const top = (stackTops ? (stackTops[si] as number[]) : (values[si] as (number | null)[])).map((v, i) =>
                v === null ? null : { x: xs[i] as number, y: y(v) },
              );
              const segs = runs(top);
              return (
                <G key={`${si}-${sr.key}`}>
                  {area
                    ? segs.map((seg, k) => {
                        const bottom: Point[] =
                          stackTops && si > 0
                            ? seg.map((p) => {
                                const idx = xs.indexOf(p.x);
                                return { x: p.x, y: y((stackTops[si - 1] as number[])[idx] as number) };
                              })
                            : seg.map((p) => ({ x: p.x, y: baseY }));
                        return <Path key={k} d={areaPath(seg, bottom, smooth)} fill={color} fillOpacity={stackTops ? 0.7 : 0.22} />;
                      })
                    : null}
                  {segs.map((seg, k) => (
                    <Path key={k} d={linePath(seg, smooth)} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
                  ))}
                  {n <= 24
                    ? top.map((p, i) => (p ? <Circle key={i} cx={p.x} cy={p.y} r={sel === i ? 4.5 : 2.5} fill={t.colors.surface} stroke={color} strokeWidth={1.5} /> : null))
                    : null}
                </G>
              );
            })}
            {sel !== null && xs[sel] !== undefined ? (
              <Line x1={xs[sel] as number} x2={xs[sel] as number} y1={plot.top} y2={plot.bottom} stroke={t.colors.borderStrong} strokeDasharray="3 3" strokeWidth={1} />
            ) : null}
          </Svg>
        );
      }}
    </ChartFrame>
  );
}

export const LineChart = memo(function LineChart({ c }: NodeProps<'LineChart'>) {
  return <LineAreaChart c={c} area={false} />;
});
export const AreaChart = memo(function AreaChart({ c }: NodeProps<'AreaChart'>) {
  return <LineAreaChart c={c} area />;
});

// ---------------------------------------------------------------------------
// Bar (vertical / horizontal, grouped / stacked) and Combo
// ---------------------------------------------------------------------------

/** [lo, hi] extents per series per category. */
export function barExtents(values: readonly (number | null)[][], mode: 'grouped' | 'stacked'): [number, number][][] {
  const n = values[0]?.length ?? 0;
  if (mode === 'grouped') return values.map((s) => s.map((v) => [Math.min(0, v ?? 0), Math.max(0, v ?? 0)] as [number, number]));
  const pos = Array.from({ length: n }, () => 0);
  const neg = Array.from({ length: n }, () => 0);
  return values.map((s) =>
    s.map((raw, i) => {
      const v = raw ?? 0;
      if (v >= 0) {
        const lo = pos[i] as number;
        pos[i] = lo + v;
        return [lo, lo + v] as [number, number];
      }
      const hi = neg[i] as number;
      neg[i] = hi + v;
      return [hi + v, hi] as [number, number];
    }),
  );
}

function extentRange(ext: readonly [number, number][][]): [number, number] {
  let lo = 0;
  let hi = 0;
  for (const s of ext) for (const [a, b] of s) {
    lo = Math.min(lo, a);
    hi = Math.max(hi, b);
  }
  return [lo, hi];
}

export const BarChart = memo(function BarChart({ c }: NodeProps<'BarChart'>) {
  const { lang } = useI18n();
  const t = useTheme();
  const rows = useRows(c.data);
  const [sel, setSel] = useState<number | null>(null);
  const bandRef = useRef<{ start: number; size: number } | null>(null);
  const horizontal = c.orientation === 'horizontal';
  const mode = c.stacked ? 'stacked' : 'grouped';
  const colors = useMemo(() => seriesColors(c.series.length, c.palette, t.name), [c.series.length, c.palette, t.name]);
  const values = useMemo(() => seriesValues(rows, c.series), [rows, c.series]);
  const ext = useMemo(() => barExtents(values, mode), [values, mode]);
  const [lo, hi] = extentRange(ext);
  const scale = useMemo(() => niceScale(lo, hi, 4), [lo, hi]);
  const labels = useMemo(() => rows.map((r) => xLabelOf(r[c.x])), [rows, c.x]);
  const n = rows.length;
  const rowPx = Math.max(26, mode === 'grouped' ? c.series.length * 14 + 10 : 30);
  const heightPx = horizontal ? Math.max(120, n * rowPx + 32) : undefined;

  return (
    <ChartFrame
      title={c.title}
      summary={c.summary}
      heightToken={c.height}
      heightPx={heightPx}
      legend={legendFor(c.series, colors)}
      readout={readoutFor(rows, c.x, sel, c.series, c.unit)}
      onTap={n > 0 ? (x, yy) => setSel(bandAt(horizontal ? yy : x, horizontal, n, bandRef.current)) : undefined}
    >
      {({ width, height }) => {
        if (horizontal) {
          const labelW = Math.min(96, Math.max(40, Math.round(width * 0.3)));
          const plot: Plot = { left: labelW, top: 6, right: width - 12, bottom: height - 22, w: Math.max(1, width - 12 - labelW), h: Math.max(1, height - 28) };
          const xOf = linear(scale.min, scale.max, plot.left, plot.right);
          const band = plot.h / Math.max(1, n);
          bandRef.current = { start: plot.top, size: band };
          const inner = band * BAND_FILL;
          const barH = mode === 'grouped' ? inner / c.series.length : inner;
          return (
            <Svg width={width} height={height}>
              {scale.ticks.map((tick) => (
                <G key={tick}>
                  <Line x1={xOf(tick)} x2={xOf(tick)} y1={plot.top} y2={plot.bottom} stroke={tick === 0 ? t.colors.borderStrong : t.colors.border} strokeWidth={1} />
                  <SvgText fontFamily={sans.regular} x={xOf(tick)} y={plot.bottom + 14} fontSize={FONT} fill={t.colors.textMuted} textAnchor="middle">
                    {formatCompact(tick, lang)}
                  </SvgText>
                </G>
              ))}
              {labels.map((label, i) => (
                <SvgText fontFamily={sans.regular} key={i} x={plot.left - 6} y={plot.top + band * i + band / 2 + 3.5} fontSize={FONT} fill={sel === i ? t.colors.text : t.colors.textMuted} textAnchor="end">
                  {truncate(label, Math.floor(labelW / 6))}
                </SvgText>
              ))}
              {c.series.map((sr, si) =>
                (ext[si] as [number, number][]).map(([a, b], i) => {
                  const y0 = plot.top + band * i + (band - inner) / 2 + (mode === 'grouped' ? si * barH : 0);
                  const x0 = xOf(a);
                  const x1 = xOf(b);
                  return (
                    <Rect key={`${si}-${i}`} x={Math.min(x0, x1)} y={y0} width={Math.max(1, Math.abs(x1 - x0))} height={Math.max(1, barH - (mode === 'grouped' ? 1 : 0))} rx={2} fill={colors[si] as string} opacity={sel === null || sel === i ? 1 : 0.45} />
                  );
                }),
              )}
            </Svg>
          );
        }
        const plot = makePlot(width, height, scale.ticks.map((v) => formatCompact(v, lang)));
        const y = linear(scale.min, scale.max, plot.bottom, plot.top);
        const band = plot.w / Math.max(1, n);
        bandRef.current = { start: plot.left, size: band };
        const inner = band * BAND_FILL;
        const barW = mode === 'grouped' ? inner / c.series.length : inner;
        const centers = rows.map((_, i) => plot.left + band * i + band / 2);
        return (
          <Svg width={width} height={height}>
            <YGrid plot={plot} scale={scale} y={y} theme={t} unit={c.unit} />
            <XLabels labels={labels} xs={centers} plot={plot} theme={t} minPx={Math.max(40, band)} />
            {c.series.map((sr, si) =>
              (ext[si] as [number, number][]).map(([a, b], i) => {
                const x0 = plot.left + band * i + (band - inner) / 2 + (mode === 'grouped' ? si * barW : 0);
                const y0 = y(b);
                const y1 = y(a);
                return (
                  <Rect key={`${si}-${i}`} x={x0} y={y0} width={Math.max(1, barW - (mode === 'grouped' && c.series.length > 1 ? 1 : 0))} height={Math.max(1, y1 - y0)} rx={2} fill={colors[si] as string} opacity={sel === null || sel === i ? 1 : 0.45} />
                );
              }),
            )}
          </Svg>
        );
      }}
    </ChartFrame>
  );
});

function bandAt(pos: number, _horizontal: boolean, n: number, band: { start: number; size: number } | null): number | null {
  if (!band || n === 0) return null;
  const i = Math.floor((pos - band.start) / band.size);
  return i >= 0 && i < n ? i : null;
}

export const ComboChart = memo(function ComboChart({ c }: NodeProps<'ComboChart'>) {
  const { lang } = useI18n();
  const t = useTheme();
  const rows = useRows(c.data);
  const all = useMemo(() => [...c.bars, ...c.lines], [c.bars, c.lines]);
  const colors = useMemo(() => seriesColors(all.length, c.palette, t.name), [all.length, c.palette, t.name]);
  const barVals = useMemo(() => seriesValues(rows, c.bars), [rows, c.bars]);
  const lineVals = useMemo(() => seriesValues(rows, c.lines), [rows, c.lines]);
  const ext = useMemo(() => barExtents(barVals, 'grouped'), [barVals]);
  const [bLo, bHi] = extentRange(ext);
  const [lLo, lHi] = valueRange(lineVals, false);
  const scale = useMemo(() => niceScale(Math.min(bLo, lLo), Math.max(bHi, lHi), 4), [bLo, bHi, lLo, lHi]);
  const labels = useMemo(() => rows.map((r) => xLabelOf(r[c.x])), [rows, c.x]);
  const [sel, setSel] = useState<number | null>(null);
  const bandRef = useRef<{ start: number; size: number } | null>(null);
  const n = rows.length;
  return (
    <ChartFrame
      title={c.title}
      summary={c.summary}
      heightToken={c.height}
      legend={legendFor(all, colors) ?? all.map((sr, i) => ({ label: sr.label, color: colors[i] as string }))}
      readout={readoutFor(rows, c.x, sel, all, c.unit)}
      onTap={n > 0 ? (x) => setSel(bandAt(x, false, n, bandRef.current)) : undefined}
    >
      {({ width, height }) => {
        const plot = makePlot(width, height, scale.ticks.map((v) => formatCompact(v, lang)));
        const y = linear(scale.min, scale.max, plot.bottom, plot.top);
        const band = plot.w / Math.max(1, n);
        bandRef.current = { start: plot.left, size: band };
        const inner = band * BAND_FILL;
        const barW = inner / Math.max(1, c.bars.length);
        const centers = rows.map((_, i) => plot.left + band * i + band / 2);
        return (
          <Svg width={width} height={height}>
            <YGrid plot={plot} scale={scale} y={y} theme={t} unit={c.unit} />
            <XLabels labels={labels} xs={centers} plot={plot} theme={t} minPx={Math.max(40, band)} />
            {c.bars.map((sr, si) =>
              (ext[si] as [number, number][]).map(([a, b], i) => (
                <Rect key={`${si}-${i}`} x={plot.left + band * i + (band - inner) / 2 + si * barW} y={y(b)} width={Math.max(1, barW - 1)} height={Math.max(1, y(a) - y(b))} rx={2} fill={colors[si] as string} opacity={sel === null || sel === i ? 1 : 0.45} />
              )),
            )}
            {c.lines.map((sr, li) => {
              const color = colors[c.bars.length + li] as string;
              const pts = (lineVals[li] as (number | null)[]).map((v, i) => (v === null ? null : { x: centers[i] as number, y: y(v) }));
              return (
                <G key={`${li}-${sr.key}`}>
                  {runs(pts).map((seg, k) => (
                    <Path key={k} d={linePath(seg)} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
                  ))}
                  {pts.map((p, i) => (p ? <Circle key={i} cx={p.x} cy={p.y} r={sel === i ? 4.5 : 2.5} fill={t.colors.surface} stroke={color} strokeWidth={1.5} /> : null))}
                </G>
              );
            })}
          </Svg>
        );
      }}
    </ChartFrame>
  );
});

// ---------------------------------------------------------------------------
// Histogram
// ---------------------------------------------------------------------------

export const Histogram = memo(function Histogram({ c }: NodeProps<'Histogram'>) {
  const { tx, lang } = useI18n();
  const t = useTheme();
  const rows = useRows(c.data);
  const [sel, setSel] = useState<number | null>(null);
  const bandRef = useRef<{ start: number; size: number } | null>(null);
  const bins = useMemo(() => {
    const vals = rows.map((r) => toNumber(r[c.value])).filter((v): v is number => v !== null);
    return histogramBins(vals, c.bins ?? 10);
  }, [rows, c.value, c.bins]);
  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const scale = useMemo(() => niceScale(0, maxCount, 4), [maxCount]);
  const color = seriesColors(1, c.palette, t.name)[0] as string;
  const readout =
    sel !== null && bins[sel]
      ? `${formatCompact((bins[sel] as { start: number }).start, lang)}–${formatCompact((bins[sel] as { end: number }).end, lang)}${c.unit ?? ''}: ${tx.countValue((bins[sel] as { count: number }).count)}`
      : undefined;
  return (
    <ChartFrame
      title={c.title}
      summary={c.summary}
      heightToken={c.height}
      readout={readout}
      onTap={bins.length > 0 ? (x) => setSel(bandAt(x, false, bins.length, bandRef.current)) : undefined}
    >
      {({ width, height }) => {
        const plot = makePlot(width, height, scale.ticks.map((v) => String(v)));
        const y = linear(scale.min, scale.max, plot.bottom, plot.top);
        const band = plot.w / Math.max(1, bins.length);
        bandRef.current = { start: plot.left, size: band };
        const centers = bins.map((_, i) => plot.left + band * i + band / 2);
        return (
          <Svg width={width} height={height}>
            <YGrid plot={plot} scale={scale} y={y} theme={t} />
            <XLabels labels={bins.map((b) => formatCompact(b.start, lang))} xs={centers} plot={plot} theme={t} minPx={44} />
            {bins.map((b, i) => (
              <Rect key={i} x={plot.left + band * i + 1} y={y(b.count)} width={Math.max(1, band - 2)} height={Math.max(0, plot.bottom - y(b.count))} rx={radiusTokens.sm / 3} fill={color} opacity={sel === null || sel === i ? 1 : 0.45} />
            ))}
          </Svg>
        );
      }}
    </ChartFrame>
  );
});

// ---------------------------------------------------------------------------
// Scatter (reduced: no zoom, tap-free; sizes and groups supported)
// ---------------------------------------------------------------------------

export const ScatterChart = memo(function ScatterChart({ c }: NodeProps<'ScatterChart'>) {
  const { lang } = useI18n();
  const t = useTheme();
  const rows = useRows(c.data);
  const pts = useMemo(
    () =>
      rows
        .map((r) => ({ x: toNumber(r[c.x]), y: toNumber(r[c.y]), size: c.size ? toNumber(r[c.size]) : null, group: c.group ? String(r[c.group] ?? '') : '' }))
        .filter((p): p is { x: number; y: number; size: number | null; group: string } => p.x !== null && p.y !== null),
    [rows, c.x, c.y, c.size, c.group],
  );
  const groups = useMemo(() => [...new Set(pts.map((p) => p.group))], [pts]);
  const colors = useMemo(() => seriesColors(Math.max(1, groups.length), c.palette, t.name), [groups.length, c.palette, t.name]);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const xScale = useMemo(() => niceScale(Math.min(...xs, 0), Math.max(...xs, 1), 4), [xs]);
  const yScale = useMemo(() => niceScale(Math.min(...ys, 0), Math.max(...ys, 1), 4), [ys]);
  const sizes = pts.map((p) => p.size).filter((v): v is number => v !== null);
  const sMin = Math.min(...sizes);
  const sMax = Math.max(...sizes);
  return (
    <ChartFrame
      title={c.title}
      summary={c.summary}
      heightToken={c.height}
      legend={c.group && groups.length > 1 ? groups.map((g, i) => ({ label: g || '-', color: colors[i] as string })) : undefined}
    >
      {({ width, height }) => {
        const plot = makePlot(width, height, yScale.ticks.map((v) => formatCompact(v, lang)));
        const y = linear(yScale.min, yScale.max, plot.bottom, plot.top);
        const x = linear(xScale.min, xScale.max, plot.left, plot.right);
        return (
          <Svg width={width} height={height}>
            <YGrid plot={plot} scale={yScale} y={y} theme={t} unit={c.unit} />
            {xScale.ticks.map((tick) => (
              <SvgText fontFamily={sans.regular} key={tick} x={x(tick)} y={plot.bottom + 14} fontSize={FONT} fill={t.colors.textMuted} textAnchor="middle">
                {formatCompact(tick, lang)}
              </SvgText>
            ))}
            {pts.map((p, i) => {
              const r = p.size !== null && sMax > sMin ? 3 + ((p.size - sMin) / (sMax - sMin)) * 7 : 4;
              return <Circle key={i} cx={x(p.x)} cy={y(p.y)} r={r} fill={colors[groups.indexOf(p.group)] as string} fillOpacity={0.65} stroke={colors[groups.indexOf(p.group)] as string} strokeWidth={1} />;
            })}
          </Svg>
        );
      }}
    </ChartFrame>
  );
});

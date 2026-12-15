import { memo, useMemo, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Svg, Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { radius, spacing } from '@tarry/shared/tokens';
import { dayKey as dayKeyOf, monthGrid } from '../calendar.js';
import { useDyn } from '../context.js';
import {
  addDays,
  formatDateKo,
  formatNumber,
  formatWithUnit,
  parseDateLike,
  startOfDay,
  weekdayLabels,
} from '../format.js';
import { RenderNode } from '../node.js';
import { textStyle, themedStyles, toneColors, useTheme, sans } from '../theme.js';
import type { NodeProps } from '../types.js';
import { ChartFrame, useRows, type Row } from './frame.js';
import {
  arcPath,
  groupSlices,
  intensityColor,
  linear,
  linePath,
  seriesColors,
  toNumber,
  type Point,
  type Slice,
} from './geometry.js';
import { useI18n } from '../i18n.js';

const useStyles = themedStyles((t) => ({
  tile: {
    flex: 1,
    padding: spacing.md,
    gap: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surface,
  },
  tileLabel: textStyle(t, 'caption', { color: t.colors.textMuted }),
  tileValue: textStyle(t, 'h2', { fontFamily: sans.bold }),
  delta: textStyle(t, 'label', { fontFamily: sans.semibold }),
  group: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginVertical: -4 },
  vega: { gap: spacing.xs, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface },
  vegaTitle: textStyle(t, 'label', { fontFamily: sans.semibold }),
  vegaNote: textStyle(t, 'caption', { color: t.colors.textMuted }),
}));

// ---------------------------------------------------------------------------
// Sparkline / StatTile / StatGroup
// ---------------------------------------------------------------------------

function SparkSvg({ values, width, height, color }: { values: readonly number[]; width: number; height: number; color: string }) {
  const t = useTheme();
  if (values.length === 0) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const x = linear(0, Math.max(1, values.length - 1), 2, width - 2);
  const y = linear(min, max === min ? min + 1 : max, height - 3, 3);
  const pts: Point[] = values.map((v, i) => ({ x: values.length === 1 ? width / 2 : x(i), y: y(v) }));
  const last = pts[pts.length - 1] as Point;
  return (
    <Svg width={width} height={height}>
      <Path d={linePath(pts, true)} stroke={color} strokeWidth={1.75} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={last.x} cy={last.y} r={2.5} fill={color} stroke={t.colors.surface} strokeWidth={1} />
    </Svg>
  );
}

export const Sparkline = memo(function Sparkline({ c }: NodeProps<'Sparkline'>) {
  const t = useTheme();
  const color = seriesColors(1, 'categorical', t.name)[0] as string;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={`${c.title}. ${c.summary}`} style={{ alignSelf: 'flex-start' }}>
      <SparkSvg values={c.values} width={96} height={28} color={color} />
    </View>
  );
});

export const StatTile = memo(function StatTile({ c }: NodeProps<'StatTile'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  const raw = useDyn<unknown>(c.value);
  const value = typeof raw === 'number' ? formatNumber(raw) : raw == null ? '-' : String(raw);
  const delta = c.delta === undefined ? undefined : typeof c.delta === 'number' ? `${c.delta > 0 ? '+' : ''}${formatNumber(c.delta)}` : c.delta;
  // when no tone is given, infer the direction from a leading sign (neutral otherwise)
  const tone = c.deltaTone ?? 'neutral';
  const spark = c.sparkline && c.sparkline.length > 1 ? c.sparkline : undefined;
  return (
    <View style={s.tile} accessible accessibilityLabel={`${c.label} ${value}${delta ? tx.statChange(delta) : ''}`}>
      <Text style={s.tileLabel} numberOfLines={1}>
        {c.label}
      </Text>
      <Text style={s.tileValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {delta ? <Text style={[s.delta, { color: toneColors(t, tone).solid }]}>{delta}</Text> : <View />}
        {spark ? <SparkSvg values={spark} width={64} height={24} color={toneColors(t, c.deltaTone ?? 'info').solid} /> : null}
      </View>
    </View>
  );
});

/** KPI tiles: two columns on a phone (docs/UI-CATALOG.md: StatGroup ✅ 2열). */
export const StatGroup = memo(function StatGroup({ c, depth }: NodeProps<'StatGroup'>) {
  const { s } = useStyles();
  return (
    <View style={s.group}>
      {c.tiles.map((id) => (
        <View key={id} style={{ width: '50%', padding: 4, flexDirection: 'row' }}>
          <RenderNode id={id} depth={depth + 1} />
        </View>
      ))}
    </View>
  );
});

// ---------------------------------------------------------------------------
// Pie / donut
// ---------------------------------------------------------------------------

export const PieChart = memo(function PieChart({ c }: NodeProps<'PieChart'>) {
  const { tx } = useI18n();
  const t = useTheme();
  const rows = useRows(c.data);
  const [sel, setSel] = useState<number | null>(null);
  const slices = useMemo<Slice[]>(
    () =>
      groupSlices(
        rows.flatMap((r) => {
          const v = toNumber(r[c.value]);
          return v === null ? [] : [{ label: String(r[c.label] ?? ''), value: v }];
        }),
        6,
        tx.other,
      ),
    [rows, c.label, c.value, tx.other],
  );
  const colors = useMemo(() => seriesColors(Math.max(1, slices.length), c.palette, t.name), [slices.length, c.palette, t.name]);
  const total = slices.reduce((sum, sl) => sum + sl.value, 0);
  const pct = (v: number) => (total > 0 ? `${Math.round((v / total) * 1000) / 10}%` : '-');
  const readout = sel !== null && slices[sel] ? `${(slices[sel] as Slice).label}: ${formatWithUnit((slices[sel] as Slice).value, c.unit)} (${pct((slices[sel] as Slice).value)})` : ' ';
  return (
    <ChartFrame
      title={c.title}
      summary={c.summary}
      heightToken={c.height}
      readout={readout}
      legend={slices.map((sl, i) => ({
        label: `${sl.label} ${pct(sl.value)}`,
        color: colors[i] as string,
        onPress: () => setSel((prev) => (prev === i ? null : i)),
        active: sel === null || sel === i,
      }))}
    >
      {({ width, height }) => {
        const size = Math.min(width, height);
        const cx = width / 2;
        const cy = height / 2;
        const rOuter = size / 2 - 6;
        const rInner = c.donut ? rOuter * 0.6 : 0;
        let angle = 0;
        return (
          <Svg width={width} height={height}>
            {total <= 0 ? (
              <Circle cx={cx} cy={cy} r={rOuter} fill="none" stroke={t.colors.border} strokeWidth={rOuter - rInner || 2} />
            ) : (
              slices.map((sl, i) => {
                const sweep = (sl.value / total) * Math.PI * 2;
                const a0 = angle;
                angle += sweep;
                const grow = sel === i ? 4 : 0;
                return (
                  <Path
                    key={`${sl.label}-${i}`}
                    d={arcPath(cx, cy, rOuter + grow, rInner, a0, a0 + sweep)}
                    fill={colors[i] as string}
                    opacity={sel === null || sel === i ? 1 : 0.45}
                    stroke={t.colors.surface}
                    strokeWidth={1.5}
                  />
                );
              })
            )}
            {c.donut && c.centerText ? (
              <SvgText x={cx} y={cy + 5} fontSize={15} fontFamily={sans.bold} fill={t.colors.text} textAnchor="middle">
                {c.centerText}
              </SvgText>
            ) : null}
          </Svg>
        );
      }}
    </ChartFrame>
  );
});

// ---------------------------------------------------------------------------
// Progress ring
// ---------------------------------------------------------------------------

export const ProgressRing = memo(function ProgressRing({ c }: NodeProps<'ProgressRing'>) {
  const t = useTheme();
  const raw = useDyn<unknown>(c.value);
  const value = Math.min(100, Math.max(0, typeof raw === 'number' && Number.isFinite(raw) ? raw : 0));
  const color = seriesColors(1, 'categorical', t.name)[0] as string;
  return (
    <ChartFrame title={c.title} summary={`${c.summary} (${c.label} ${Math.round(value)}%)`} heightPx={128}>
      {({ width, height }) => {
        const size = Math.min(width, height);
        const stroke = 12;
        const r = size / 2 - stroke / 2 - 2;
        const circ = 2 * Math.PI * r;
        const cx = width / 2;
        const cy = height / 2;
        return (
          <Svg width={width} height={height}>
            <Circle cx={cx} cy={cy} r={r} stroke={t.colors.surfaceSunken} strokeWidth={stroke} fill="none" />
            <Circle
              cx={cx}
              cy={cy}
              r={r}
              stroke={color}
              strokeWidth={stroke}
              fill="none"
              strokeLinecap="round"
              strokeDasharray={`${(value / 100) * circ} ${circ}`}
              transform={`rotate(-90 ${cx} ${cy})`}
            />
            <SvgText x={cx} y={cy + 2} fontSize={22} fontFamily={sans.bold} fill={t.colors.text} textAnchor="middle">
              {`${Math.round(value)}%`}
            </SvgText>
            <SvgText fontFamily={sans.regular} x={cx} y={cy + 20} fontSize={11} fill={t.colors.textMuted} textAnchor="middle">
              {c.label}
            </SvgText>
          </Svg>
        );
      }}
    </ChartFrame>
  );
});

// ---------------------------------------------------------------------------
// Calendar heatmap
// ---------------------------------------------------------------------------

interface HeatCell {
  date: Date;
  x: number;
  y: number;
  size: number;
  inRange: boolean;
}

export function heatmapDays(range: 'week' | 'month' | 'year', end: Date): Date[][] {
  // returns columns (weeks) of 7 days, Sunday first; week/month use rows-as-weeks layouts upstream
  if (range === 'week') return [Array.from({ length: 7 }, (_, i) => addDays(startOfDay(end), i - 6))];
  if (range === 'month') return monthGrid(end.getFullYear(), end.getMonth()).map((w) => w.map((c) => c.date));
  const last = startOfDay(end);
  const start = addDays(last, -(52 * 7 + last.getDay()));
  return Array.from({ length: 53 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
}

export const CalendarHeatmap = memo(function CalendarHeatmap({ c }: NodeProps<'CalendarHeatmap'>) {
  const { tx, lang } = useI18n();
  const t = useTheme();
  const rows = useRows(c.data);
  const [sel, setSel] = useState<string | null>(null);
  const cellsRef = useRef<HeatCell[]>([]);

  const { totals, end } = useMemo(() => {
    const m = new Map<string, number>();
    let latest: Date | null = null;
    for (const r of rows as Row[]) {
      const d = parseDateLike(String(r[c.date] ?? ''));
      const v = toNumber(r[c.value]);
      if (!d || v === null) continue;
      m.set(dayKeyOf(d), (m.get(dayKeyOf(d)) ?? 0) + v);
      if (!latest || d > latest) latest = d;
    }
    return { totals: m, end: latest ?? new Date() };
  }, [rows, c.date, c.value]);

  const days = useMemo(() => heatmapDays(c.range, end), [c.range, end]);
  const max = useMemo(() => {
    let m = 0;
    for (const col of days) for (const d of col) m = Math.max(m, totals.get(dayKeyOf(d)) ?? 0);
    return m;
  }, [days, totals]);

  const readout = sel ? `${formatDateKo(parseDateLike(sel) as Date, undefined, lang)}: ${formatWithUnit(totals.get(sel) ?? 0, c.unit)}` : ' ';
  const colorOf = (key: string): string => {
    const v = totals.get(key);
    return v === undefined || v === 0 || max === 0 ? t.colors.surfaceSunken : intensityColor(0.2 + 0.8 * (v / max), c.palette, t.name);
  };
  const heightPx = c.range === 'week' ? 88 : c.range === 'month' ? 24 + days.length * 36 : 128;

  return (
    <ChartFrame
      title={c.title}
      summary={c.summary}
      heightPx={heightPx}
      readout={readout}
      onTap={(x, y) => {
        const hit = cellsRef.current.find((cell) => x >= cell.x && x <= cell.x + cell.size && y >= cell.y && y <= cell.y + cell.size && cell.inRange);
        setSel(hit ? dayKeyOf(hit.date) : null);
      }}
    >
      {({ width, height }) => {
        const cells: HeatCell[] = [];
        let body: ReactNode;
        if (c.range === 'year') {
          const labelW = 14;
          const gap = 2;
          const cols = days.length;
          const size = Math.max(3, Math.floor((width - labelW - gap * (cols - 1)) / cols));
          const top = 14;
          body = days.map((col, wi) =>
            col.map((d, di) => {
              const x = labelW + wi * (size + gap);
              const y = top + di * (size + gap);
              const inRange = d <= startOfDay(end);
              if (inRange) cells.push({ date: d, x, y, size, inRange });
              const key = dayKeyOf(d);
              return inRange ? <Rect key={key} x={x} y={y} width={size} height={size} rx={2} fill={colorOf(key)} stroke={sel === key ? t.colors.text : 'none'} strokeWidth={1} /> : null;
            }),
          );
          const monthLabels = days.flatMap((col, wi) => {
            const first = col[0] as Date;
            return first.getDate() <= 7 ? [<SvgText fontFamily={sans.regular} key={`m${wi}`} x={labelW + wi * (size + gap)} y={9} fontSize={9} fill={t.colors.textMuted}>{tx.monthShort(first.getMonth())}</SvgText>] : [];
          });
          body = (
            <G>
              {monthLabels}
              {body}
              {[1, 3, 5].map((di) => (
                <SvgText fontFamily={sans.regular} key={di} x={0} y={top + di * (size + gap) + size - 1} fontSize={8} fill={t.colors.textMuted}>
                  {weekdayLabels(lang)[di]}
                </SvgText>
              ))}
            </G>
          );
        } else if (c.range === 'week') {
          const gap = 4;
          const size = Math.floor((width - gap * 6) / 7);
          const col = days[0] as Date[];
          body = col.map((d, i) => {
            const x = i * (size + gap);
            const key = dayKeyOf(d);
            cells.push({ date: d, x, y: 16, size, inRange: true });
            return (
              <G key={key}>
                <SvgText fontFamily={sans.regular} x={x + size / 2} y={10} fontSize={9} fill={t.colors.textMuted} textAnchor="middle">
                  {weekdayLabels(lang)[d.getDay()]}
                </SvgText>
                <Rect x={x} y={16} width={size} height={size} rx={4} fill={colorOf(key)} stroke={sel === key ? t.colors.text : 'none'} strokeWidth={1.5} />
                <SvgText fontFamily={sans.regular} x={x + size / 2} y={16 + size / 2 + 4} fontSize={11} fill={t.colors.text} textAnchor="middle">
                  {d.getDate()}
                </SvgText>
              </G>
            );
          });
        } else {
          const gap = 3;
          const size = Math.min(34, Math.floor((width - gap * 6) / 7));
          const month = end.getMonth();
          body = (
            <G>
              {weekdayLabels(lang).map((w, i) => (
                <SvgText fontFamily={sans.regular} key={w} x={i * (size + gap) + size / 2} y={10} fontSize={9} fill={t.colors.textMuted} textAnchor="middle">
                  {w}
                </SvgText>
              ))}
              {days.map((week, wi) =>
                week.map((d, di) => {
                  const inMonth = d.getMonth() === month;
                  const x = di * (size + gap);
                  const y = 16 + wi * (size + gap);
                  const key = dayKeyOf(d);
                  if (inMonth) cells.push({ date: d, x, y, size, inRange: true });
                  return inMonth ? (
                    <G key={key}>
                      <Rect x={x} y={y} width={size} height={size} rx={4} fill={colorOf(key)} stroke={sel === key ? t.colors.text : 'none'} strokeWidth={1.5} />
                      <SvgText fontFamily={sans.regular} x={x + size / 2} y={y + size / 2 + 4} fontSize={11} fill={t.colors.text} textAnchor="middle">
                        {d.getDate()}
                      </SvgText>
                    </G>
                  ) : null;
                }),
              )}
            </G>
          );
        }
        cellsRef.current = cells;
        return (
          <Svg width={width} height={height}>
            {body}
          </Svg>
        );
      }}
    </ChartFrame>
  );
});

// ---------------------------------------------------------------------------
// Timeline (reduced: one bar per row, labels above the bars)
// ---------------------------------------------------------------------------

const ROW_H = 40;

export const TimelineChart = memo(function TimelineChart({ c }: NodeProps<'TimelineChart'>) {
  const { tx, lang } = useI18n();
  const t = useTheme();
  const items = useMemo(
    () =>
      c.items.flatMap((it) => {
        const a = parseDateLike(it.start);
        const b = parseDateLike(it.end);
        if (!a || !b) return [];
        const [start, end] = a <= b ? [a, b] : [b, a];
        return [{ label: it.label, group: it.group ?? '', start, end }];
      }),
    [c.items],
  );
  const groups = useMemo(() => [...new Set(items.map((i) => i.group))], [items]);
  const colors = useMemo(() => seriesColors(Math.max(1, groups.length), c.palette, t.name), [groups.length, c.palette, t.name]);
  const min = Math.min(...items.map((i) => i.start.getTime()));
  const max = Math.max(...items.map((i) => i.end.getTime()));
  const [sel, setSel] = useState<number | null>(null);
  const readout = sel !== null && items[sel] ? `${(items[sel] as { label: string }).label}: ${formatDateKo((items[sel] as { start: Date }).start, undefined, lang)} – ${formatDateKo((items[sel] as { end: Date }).end, undefined, lang)}` : ' ';
  const heightPx = Math.max(96, items.length * ROW_H + 28);
  return (
    <ChartFrame
      title={c.title}
      summary={c.summary}
      heightPx={heightPx}
      readout={readout}
      legend={groups.length > 1 || (groups[0] ?? '') !== '' ? groups.map((g, i) => ({ label: g || tx.other, color: colors[i] as string })) : undefined}
      onTap={(_, y) => {
        const i = Math.floor((y - 4) / ROW_H);
        setSel(i >= 0 && i < items.length ? i : null);
      }}
    >
      {({ width, height }) => {
        const left = 4;
        const right = width - 4;
        const x = linear(min, max === min ? min + 1 : max, left, right);
        const ticks = 3;
        return (
          <Svg width={width} height={height}>
            {Array.from({ length: ticks + 1 }, (_, k) => {
              const ms = min + ((max - min) * k) / ticks;
              const px = x(ms);
              return (
                <G key={k}>
                  <Line x1={px} x2={px} y1={0} y2={height - 18} stroke={t.colors.border} strokeWidth={1} />
                  <SvgText fontFamily={sans.regular} x={px} y={height - 5} fontSize={9} fill={t.colors.textMuted} textAnchor={k === 0 ? 'start' : k === ticks ? 'end' : 'middle'}>
                    {`${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`}
                  </SvgText>
                </G>
              );
            })}
            {items.map((it, i) => {
              const x0 = x(it.start.getTime());
              const x1 = Math.max(x0 + 4, x(it.end.getTime()));
              const y0 = 4 + i * ROW_H;
              return (
                <G key={`${it.label}-${i}`} opacity={sel === null || sel === i ? 1 : 0.45}>
                  <SvgText fontFamily={sans.regular} x={Math.min(x0, width - 80)} y={y0 + 11} fontSize={11} fill={t.colors.text}>
                    {it.label.length > 24 ? `${it.label.slice(0, 23)}…` : it.label}
                  </SvgText>
                  <Rect x={x0} y={y0 + 16} width={x1 - x0} height={14} rx={4} fill={colors[groups.indexOf(it.group)] as string} />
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
// VegaChart: PC only. GUI-11: show the summary.
// ---------------------------------------------------------------------------

export const VegaChart = memo(function VegaChart({ c }: NodeProps<'VegaChart'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  return (
    <View style={s.vega} accessible accessibilityRole="summary" accessibilityLabel={`${c.title}. ${c.summary}`}>
      <Text style={s.vegaTitle}>{c.title}</Text>
      <Text style={textStyle(t, 'body')}>{c.summary}</Text>
      <Text style={s.vegaNote}>{tx.vegaNote}</Text>
    </View>
  );
});

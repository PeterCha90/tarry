/** Basic chart types, drawn with Recharts. Colors are assigned here from tokens; agents never pick them. */
import { useMemo, type ReactNode } from 'react';
import {
  Area,
  AreaChart as RAreaChart,
  Bar,
  BarChart as RBarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart as RLineChart,
  Pie,
  PieChart as RPieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart as RScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import type { ComponentOf } from '@tarry/a2ui';
import { colorsFor } from '@tarry/shared/tokens';
import { useEnv, useRows } from '../env.js';
import { formatNumber } from '../format.js';
import { paletteColors } from '../theme.js';
import { ChartFrame, ChartSummary, heightPx } from './ChartFrame.js';
import { histogramBins, numericRows, pieSlices, toNumber, type Row } from './data.js';
import { useI18n, type Language } from '../i18n.js';

/** Used before the container is measured (and in jsdom, which has no layout). */
const INITIAL_WIDTH = 480;

function useAxisStyle() {
  const { theme } = useEnv();
  const colors = colorsFor(theme);
  return {
    tick: { fill: colors.textMuted, fontSize: 12 },
    axisLine: { stroke: colors.borderStrong },
    tickLine: { stroke: colors.borderStrong },
    grid: colors.border,
    tooltip: {
      contentStyle: {
        background: colors.surfaceRaised,
        border: `1px solid ${colors.border}`,
        borderRadius: 8,
        color: colors.text,
        fontSize: 13,
      },
      labelStyle: { color: colors.text },
      itemStyle: { color: colors.text },
    },
    legend: { fontSize: 12, color: colors.textMuted },
    legendText: (v: unknown) => <span style={{ color: colors.textMuted }}>{String(v)}</span>,
  };
}

function valueFormatter(unit: string | undefined, lang: Language = 'ko') {
  return (v: unknown) => {
    const n = toNumber(v);
    return n === null ? String(v ?? '') : formatNumber(n, unit, lang);
  };
}

function Plot({ height, children }: { height: number; children: ReactNode }) {
  return (
    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: INITIAL_WIDTH, height }}>
      {children as never}
    </ResponsiveContainer>
  );
}

type Common = {
  title: string;
  summary: string;
  height?: 'sm' | 'md' | 'lg' | undefined;
  palette?: 'categorical' | 'sequential' | 'diverging' | undefined;
  unit?: string | undefined;
};

function Empty({ c }: { c: { title: string; summary: string } }) {
  const { tx } = useI18n();
  return <ChartSummary title={c.title} summary={c.summary} note={tx.noData} />;
}

type SeriesDef = { key: string; label: string };

function useSeries(c: Common & { series: SeriesDef[] }) {
  const { theme } = useEnv();
  return paletteColors(c.series.length, c.palette, theme);
}

// ---------------------------------------------------------------- line / area

export function LineChart({ c }: { c: ComponentOf<'LineChart'> }) {
  const a = useAxisStyle();
  const raw = useRows(c.data);
  const rows = useMemo(() => numericRows(raw, c.series.map((s) => s.key)), [raw, c.series]);
  const colors = useSeries(c);
  const h = heightPx(c.height);
  if (rows.length === 0) return <Empty c={c} />;
  const fmt = valueFormatter(c.unit);
  return (
    <ChartFrame title={c.title} summary={c.summary} height={h}>
      <Plot height={h}>
        <RLineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid stroke={a.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey={c.x} tick={a.tick} axisLine={a.axisLine} tickLine={a.tickLine} minTickGap={16} />
          <YAxis tick={a.tick} axisLine={false} tickLine={false} width={44} tickFormatter={fmt} />
          <Tooltip {...a.tooltip} formatter={fmt as never} />
          {c.series.length > 1 && <Legend wrapperStyle={a.legend} formatter={a.legendText as never} />}
          {c.series.map((s, i) => (
            <Line
              key={s.key}
              dataKey={s.key}
              name={s.label}
              type={c.curve === 'smooth' ? 'monotone' : 'linear'}
              stroke={colors[i]}
              strokeWidth={2}
              dot={rows.length <= 40}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </RLineChart>
      </Plot>
    </ChartFrame>
  );
}

export function AreaChart({ c }: { c: ComponentOf<'AreaChart'> }) {
  const a = useAxisStyle();
  const raw = useRows(c.data);
  const rows = useMemo(() => numericRows(raw, c.series.map((s) => s.key)), [raw, c.series]);
  const colors = useSeries(c);
  const h = heightPx(c.height);
  if (rows.length === 0) return <Empty c={c} />;
  const fmt = valueFormatter(c.unit);
  return (
    <ChartFrame title={c.title} summary={c.summary} height={h}>
      <Plot height={h}>
        <RAreaChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid stroke={a.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey={c.x} tick={a.tick} axisLine={a.axisLine} tickLine={a.tickLine} minTickGap={16} />
          <YAxis tick={a.tick} axisLine={false} tickLine={false} width={44} tickFormatter={fmt} />
          <Tooltip {...a.tooltip} formatter={fmt as never} />
          {c.series.length > 1 && <Legend wrapperStyle={a.legend} formatter={a.legendText as never} />}
          {c.series.map((s, i) => (
            <Area
              key={s.key}
              dataKey={s.key}
              name={s.label}
              type="monotone"
              stroke={colors[i]}
              fill={colors[i]}
              fillOpacity={0.25}
              strokeWidth={2}
              {...(c.stacked ? { stackId: 'stack' } : {})}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </RAreaChart>
      </Plot>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- bar

export function BarChart({ c }: { c: ComponentOf<'BarChart'> }) {
  const a = useAxisStyle();
  const raw = useRows(c.data);
  const rows = useMemo(() => numericRows(raw, c.series.map((s) => s.key)), [raw, c.series]);
  const colors = useSeries(c);
  const horizontal = c.orientation === 'horizontal';
  const h = heightPx(c.height);
  if (rows.length === 0) return <Empty c={c} />;
  const fmt = valueFormatter(c.unit);
  return (
    <ChartFrame title={c.title} summary={c.summary} height={h}>
      <Plot height={h}>
        <RBarChart
          data={rows}
          layout={horizontal ? 'vertical' : 'horizontal'}
          margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
          accessibilityLayer={false}
        >
          <CartesianGrid stroke={a.grid} strokeDasharray="3 3" vertical={horizontal} horizontal={!horizontal} />
          {horizontal ? (
            <>
              <XAxis type="number" tick={a.tick} axisLine={a.axisLine} tickLine={a.tickLine} tickFormatter={fmt} />
              <YAxis type="category" dataKey={c.x} tick={a.tick} axisLine={false} tickLine={false} width={72} />
            </>
          ) : (
            <>
              <XAxis dataKey={c.x} tick={a.tick} axisLine={a.axisLine} tickLine={a.tickLine} minTickGap={8} />
              <YAxis tick={a.tick} axisLine={false} tickLine={false} width={44} tickFormatter={fmt} />
            </>
          )}
          <Tooltip {...a.tooltip} formatter={fmt as never} cursor={{ fill: a.grid, fillOpacity: 0.4 }} />
          {c.series.length > 1 && <Legend wrapperStyle={a.legend} formatter={a.legendText as never} />}
          {c.series.map((s, i) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              fill={colors[i]}
              radius={[3, 3, 0, 0]}
              {...(c.stacked ? { stackId: 'stack' } : {})}
              isAnimationActive={false}
            />
          ))}
        </RBarChart>
      </Plot>
    </ChartFrame>
  );
}

export function Histogram({ c }: { c: ComponentOf<'Histogram'> }) {
  const { tx, lang } = useI18n();
  const a = useAxisStyle();
  const { theme } = useEnv();
  const raw = useRows(c.data);
  const bins = useMemo(() => histogramBins(raw, c.value, c.bins ?? 10), [raw, c.value, c.bins]);
  const color = paletteColors(1, c.palette, theme)[0];
  const h = heightPx(c.height);
  if (bins.length === 0) return <Empty c={c} />;
  return (
    <ChartFrame title={c.title} summary={c.summary} height={h}>
      <Plot height={h}>
        <RBarChart data={bins} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} barCategoryGap={1} accessibilityLayer={false}>
          <CartesianGrid stroke={a.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={a.tick} axisLine={a.axisLine} tickLine={a.tickLine} minTickGap={12} />
          <YAxis allowDecimals={false} tick={a.tick} axisLine={false} tickLine={false} width={36} />
          <Tooltip {...a.tooltip} formatter={((v: unknown) => [tx.countValue(Number(v)), tx.countWord]) as never} cursor={{ fill: a.grid, fillOpacity: 0.4 }} />
          <Bar dataKey="count" name={tx.countWord} fill={color} radius={[3, 3, 0, 0]} isAnimationActive={false} />
        </RBarChart>
      </Plot>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- pie

export function PieChart({ c }: { c: ComponentOf<'PieChart'> }) {
  const { tx, lang } = useI18n();
  const a = useAxisStyle();
  const { theme } = useEnv();
  const raw = useRows(c.data);
  const slices = useMemo(() => pieSlices(raw, c.label, c.value, tx.other), [raw, c.label, c.value, tx.other]);
  const colors = paletteColors(slices.length, c.palette, theme);
  const h = heightPx(c.height);
  if (slices.length === 0) return <Empty c={c} />;
  const fmt = valueFormatter(c.unit);
  return (
    <ChartFrame title={c.title} summary={c.summary} height={h}>
      <Plot height={h}>
        <RPieChart accessibilityLayer={false}>
          <Pie
            data={slices}
            dataKey="value"
            nameKey="name"
            innerRadius={c.donut ? '55%' : 0}
            outerRadius="85%"
            paddingAngle={slices.length > 1 ? 1 : 0}
            stroke="none"
            isAnimationActive={false}
          >
            {slices.map((s, i) => (
              <Cell key={s.name} fill={colors[i]} />
            ))}
          </Pie>
          <Tooltip {...a.tooltip} formatter={fmt as never} />
          <Legend wrapperStyle={a.legend} formatter={a.legendText as never} />
        </RPieChart>
      </Plot>
      {c.donut && c.centerText && <div className="a2-donut-center">{c.centerText}</div>}
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- scatter

export function ScatterChart({ c }: { c: ComponentOf<'ScatterChart'> }) {
  const a = useAxisStyle();
  const { theme } = useEnv();
  const raw = useRows(c.data);
  const groups = useMemo(() => {
    const keys = [c.x, c.y, ...(c.size ? [c.size] : [])];
    const rows = numericRows(raw, keys).filter((r) => r[c.x] !== null && r[c.y] !== null);
    const map = new Map<string, Row[]>();
    for (const r of rows) {
      const g = c.group ? String(r[c.group] ?? '') : '';
      map.set(g, [...(map.get(g) ?? []), r]);
    }
    return [...map.entries()];
  }, [raw, c.x, c.y, c.size, c.group]);
  const colors = paletteColors(groups.length, c.palette, theme);
  const h = heightPx(c.height);
  if (groups.length === 0) return <Empty c={c} />;
  const fmt = valueFormatter(c.unit);
  return (
    <ChartFrame title={c.title} summary={c.summary} height={h}>
      <Plot height={h}>
        <RScatterChart margin={{ top: 8, right: 12, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid stroke={a.grid} strokeDasharray="3 3" />
          <XAxis type="number" dataKey={c.x} name={c.x} tick={a.tick} axisLine={a.axisLine} tickLine={a.tickLine} />
          <YAxis type="number" dataKey={c.y} name={c.y} tick={a.tick} axisLine={false} tickLine={false} width={44} tickFormatter={fmt} />
          {c.size && <ZAxis type="number" dataKey={c.size} range={[40, 400]} name={c.size} />}
          <Tooltip {...a.tooltip} cursor={{ strokeDasharray: '3 3' }} />
          {groups.length > 1 && <Legend wrapperStyle={a.legend} formatter={a.legendText as never} />}
          {groups.map(([name, data], i) => (
            <Scatter key={name} name={name || c.y} data={data} fill={colors[i]} fillOpacity={0.75} isAnimationActive={false} />
          ))}
        </RScatterChart>
      </Plot>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- combo

export function ComboChart({ c }: { c: ComponentOf<'ComboChart'> }) {
  const a = useAxisStyle();
  const { theme } = useEnv();
  const raw = useRows(c.data);
  const keys = useMemo(() => [...c.bars, ...c.lines].map((s) => s.key), [c.bars, c.lines]);
  const rows = useMemo(() => numericRows(raw, keys), [raw, keys]);
  const colors = paletteColors(c.bars.length + c.lines.length, c.palette, theme);
  const h = heightPx(c.height);
  if (rows.length === 0) return <Empty c={c} />;
  const fmt = valueFormatter(c.unit);
  return (
    <ChartFrame title={c.title} summary={c.summary} height={h}>
      <Plot height={h}>
        <ComposedChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid stroke={a.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey={c.x} tick={a.tick} axisLine={a.axisLine} tickLine={a.tickLine} minTickGap={12} />
          <YAxis tick={a.tick} axisLine={false} tickLine={false} width={44} tickFormatter={fmt} />
          <Tooltip {...a.tooltip} formatter={fmt as never} />
          <Legend wrapperStyle={a.legend} formatter={a.legendText as never} />
          {c.bars.map((s, i) => (
            <Bar key={`b-${s.key}`} dataKey={s.key} name={s.label} fill={colors[i]} radius={[3, 3, 0, 0]} isAnimationActive={false} />
          ))}
          {c.lines.map((s, i) => (
            <Line
              key={`l-${s.key}`}
              dataKey={s.key}
              name={s.label}
              type="monotone"
              stroke={colors[c.bars.length + i]}
              strokeWidth={2}
              dot={rows.length <= 40}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </ComposedChart>
      </Plot>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- sparkline

export function Sparkline({ c }: { c: ComponentOf<'Sparkline'> }) {
  const { theme } = useEnv();
  const data = useMemo(() => c.values.map((v, i) => ({ i, v })), [c.values]);
  const color = paletteColors(1, 'categorical', theme)[0];
  return (
    <span className="a2-sparkline" role="img" aria-label={`${c.title}. ${c.summary}`}>
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 120, height: 32 }}>
        <RLineChart data={data} margin={{ top: 2, right: 2, bottom: 2, left: 2 }} accessibilityLayer={false}>
          <Line dataKey="v" type="monotone" stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
        </RLineChart>
      </ResponsiveContainer>
    </span>
  );
}

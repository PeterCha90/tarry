/** Charts that are not Recharts drawings: KPI tiles, ring, heatmap, timeline. */
import { useEffect, useMemo, useRef } from 'react';
import type { ComponentOf } from '@tarry/a2ui';
import { sequentialStep } from '@tarry/shared/tokens';
import { useDyn, useEnv, useRows } from '../env.js';
import { formatDate, formatDateTime, formatNumber, parseDate } from '../format.js';
import { Children } from '../node.js';
import { paletteColors } from '../theme.js';
import { ChartFrame, ChartSummary, heightPx } from './ChartFrame.js';
import { heatmapCells, timelineSpan } from './data.js';
import { useI18n } from '../i18n.js';

// ---------------------------------------------------------------- ProgressRing

export function ProgressRing({ c }: { c: ComponentOf<'ProgressRing'> }) {
  const raw = useDyn<number>(c.value);
  const value = typeof raw === 'number' && Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0;
  const r = 44;
  const circ = 2 * Math.PI * r;
  return (
    <ChartFrame title={c.title} summary={c.summary} bodyClass="a2-ring-body">
      <svg viewBox="0 0 100 100" className="a2-ring" aria-hidden="true" focusable="false">
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" className="a2-ring-track" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          strokeWidth="9"
          strokeLinecap="round"
          className="a2-ring-fill"
          strokeDasharray={`${(value / 100) * circ} ${circ}`}
          transform="rotate(-90 50 50)"
        />
      </svg>
      <div className="a2-ring-label">
        <span className="a2-ring-value">{Math.round(value)}%</span>
        <span className="a2-caption a2-muted">{c.label}</span>
      </div>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- StatTile / StatGroup

function MiniLine({ values }: { values: readonly number[] }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - ((v - min) / span) * 24 - 2}`).join(' ');
  return (
    <svg viewBox="0 0 100 28" preserveAspectRatio="none" className="a2-mini-line" aria-hidden="true" focusable="false">
      <polyline points={pts} fill="none" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function StatTile({ c }: { c: ComponentOf<'StatTile'> }) {
  const bound = useDyn<unknown>(c.value);
  const { lang } = useI18n();
  const value = typeof bound === 'number' ? formatNumber(bound, undefined, lang) : String(bound ?? '');
  return (
    <div className="a2-stat">
      <span className="a2-caption a2-muted">{c.label}</span>
      <span className="a2-stat-value">{value}</span>
      {c.delta !== undefined && <span className={`a2-stat-delta a2-tone-${c.deltaTone ?? 'neutral'}`}>{String(c.delta)}</span>}
      {c.sparkline && c.sparkline.length > 1 && <MiniLine values={c.sparkline} />}
    </div>
  );
}

export function StatGroup({ c }: { c: ComponentOf<'StatGroup'> }) {
  return (
    <div className="a2-stat-group" role="group">
      <Children ids={c.tiles} />
    </div>
  );
}

// ---------------------------------------------------------------- CalendarHeatmap

export function CalendarHeatmap({ c }: { c: ComponentOf<'CalendarHeatmap'> }) {
  const { tx, lang } = useI18n();
  const { theme } = useEnv();
  const rows = useRows(c.data);
  const { cells, max, weeks } = useMemo(() => heatmapCells(rows, c.date, c.value, c.range), [rows, c.date, c.value, c.range]);
  const scroller = useRef<HTMLDivElement>(null);
  // Long ranges overflow sideways: show the most recent weeks first.
  useEffect(() => {
    const el = scroller.current?.closest<HTMLElement>('.a2-heat-body');
    if (el) el.scrollLeft = el.scrollWidth;
  }, [weeks]);
  if (rows.length === 0) return <ChartSummary title={c.title} summary={c.summary} note={tx.noData} />;
  const days = tx.weekdaysShort;
  return (
    <ChartFrame title={c.title} summary={c.summary} bodyClass="a2-heat-body">
      <div ref={scroller} className="a2-heat" style={{ gridTemplateColumns: `auto repeat(${weeks}, minmax(10px, 1fr))` }} aria-hidden="true">
        {days.map((d, r) => (
          <span key={d} className="a2-heat-day a2-caption a2-muted" style={{ gridRow: r + 1, gridColumn: 1 }}>
            {r % 2 === 1 ? d : ''}
          </span>
        ))}
        {cells.map((cell) => (
          <span
            key={cell.key}
            className="a2-heat-cell"
            title={`${formatDate(cell.date, lang)}: ${formatNumber(cell.value, c.unit, lang)}`}
            style={{
              gridRow: cell.row + 1,
              gridColumn: cell.col + 2,
              background: cell.value > 0 ? sequentialStep(cell.value, 0, max, 'orange', theme) : 'var(--a2-surface-sunken)',
            }}
          />
        ))}
      </div>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- TimelineChart

export function TimelineChart({ c }: { c: ComponentOf<'TimelineChart'> }) {
  const { tx, lang } = useI18n();
  const { theme } = useEnv();
  const { items, min, max } = useMemo(() => timelineSpan(c.items), [c.items]);
  const groups = useMemo(() => [...new Set(items.map((i) => i.group ?? ''))], [items]);
  const colors = paletteColors(groups.length, c.palette, theme);
  if (items.length === 0) return <ChartSummary title={c.title} summary={c.summary} note={tx.noData} />;
  const span = Math.max(1, max - min);
  const h = c.height ? heightPx(c.height) : undefined;
  return (
    <ChartFrame title={c.title} summary={c.summary} bodyClass="a2-timeline-body" height={h}>
      <div className="a2-timeline" aria-hidden="true">
        {items.map((it, i) => {
          const left = ((it.start - min) / span) * 100;
          const width = Math.max(1.5, ((it.end - it.start) / span) * 100);
          const color = colors[groups.indexOf(it.group ?? '')];
          return (
            <div key={i} className="a2-timeline-row">
              <span className="a2-timeline-label a2-caption">{it.label}</span>
              <span className="a2-timeline-track">
                <span
                  className="a2-timeline-bar"
                  style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%`, background: color }}
                  title={`${it.label}: ${formatDateTime(new Date(it.start), lang)} ~ ${formatDateTime(new Date(it.end), lang)}`}
                />
              </span>
            </div>
          );
        })}
        <div className="a2-timeline-axis a2-caption a2-muted">
          <span>{formatDate(parseDate(min) as Date, lang)}</span>
          <span>{formatDate(parseDate(max) as Date, lang)}</span>
        </div>
      </div>
      {groups.length > 1 && (
        <ul className="a2-legend a2-caption">
          {groups.map((g, i) => (
            <li key={g}>
              <span className="a2-legend-swatch" style={{ background: colors[i] }} aria-hidden="true" /> {g || tx.other}
            </li>
          ))}
        </ul>
      )}
    </ChartFrame>
  );
}

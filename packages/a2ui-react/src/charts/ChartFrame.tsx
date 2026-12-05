import { useId, type ReactNode } from 'react';
import { chartHeight } from '@tarry/shared/tokens';

export type ChartHeight = 'sm' | 'md' | 'lg';

export function heightPx(h: ChartHeight | undefined): number {
  return chartHeight[h ?? 'md'];
}

/**
 * Text-only rendering of a chart: its title and summary. Used when a chart cannot be drawn (no data,
 * a render error, a blocked Vega spec) and by embedders that want a narrow-screen or screen-reader
 * alternative to the drawing.
 */
export function ChartSummary({ title, summary, note }: { title: string; summary: string; note?: string }) {
  return (
    <figure className="a2-chart a2-chart-summary">
      <figcaption className="a2-chart-title">{title}</figcaption>
      <p className="a2-text a2-text-body">{summary}</p>
      {note && <p className="a2-caption a2-muted">{note}</p>}
    </figure>
  );
}

/**
 * Wraps a drawn chart. The drawing is a single labelled image (title + summary for assistive tech);
 * the summary is also visible as text below it. Charts without title and summary cannot reach here:
 * the catalog validator rejects them.
 */
export function ChartFrame(props: {
  title: string;
  summary: string;
  height?: number | undefined;
  /** Extra class for the body (e.g. fixed aspect for heatmaps). */
  bodyClass?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  const sumId = useId();
  return (
    <figure className="a2-chart">
      <figcaption id={titleId} className="a2-chart-title">
        {props.title}
      </figcaption>
      <div
        role="img"
        aria-labelledby={titleId}
        aria-describedby={sumId}
        className={`a2-chart-body${props.bodyClass ? ` ${props.bodyClass}` : ''}`}
        style={props.height ? { height: props.height } : undefined}
      >
        {props.children}
      </div>
      <p id={sumId} className="a2-caption a2-muted a2-chart-summary-text">
        {props.summary}
      </p>
    </figure>
  );
}

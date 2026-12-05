/** Lazy chunk: the only importer of vega-embed / vega-lite. Loaded through React.lazy from VegaChart. */
import { useEffect, useRef, useState } from 'react';
import embed from 'vega-embed';
import { categoricalFor, colorsFor, type ThemeName } from '@tarry/shared/tokens';
import { ChartSummary } from './ChartFrame.js';

const blocked = () => Promise.reject(new Error('외부 데이터를 불러올 수 없어요'));

/** A loader that refuses every request: specs may only use inline `data.values`. */
const OFFLINE_LOADER = {
  load: blocked,
  sanitize: blocked,
  http: blocked,
  file: blocked,
  baseURL: '',
};

function vegaConfig(theme: ThemeName) {
  const c = colorsFor(theme);
  return {
    background: 'transparent',
    font: 'inherit',
    range: { category: [...categoricalFor(theme)] },
    view: { stroke: 'transparent' },
    axis: { labelColor: c.textMuted, titleColor: c.text, gridColor: c.border, domainColor: c.borderStrong, tickColor: c.borderStrong },
    legend: { labelColor: c.textMuted, titleColor: c.text },
    title: { color: c.text },
  };
}

export default function VegaEmbed(props: {
  spec: Record<string, unknown>;
  theme: ThemeName;
  height: number;
  title: string;
  summary: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const { spec, theme, height } = props;

  useEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    let finalize: (() => void) | undefined;
    let cancelled = false;
    setError(null);
    embed(el, { ...spec, width: 'container', height, autosize: { type: 'fit', contains: 'padding' } } as never, {
      actions: false,
      mode: 'vega-lite',
      renderer: 'svg',
      config: vegaConfig(theme) as never,
      loader: OFFLINE_LOADER as never,
    })
      .then((result) => {
        if (cancelled) result.finalize();
        else finalize = () => result.finalize();
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : '차트를 그리지 못했어요');
      });
    return () => {
      cancelled = true;
      finalize?.();
    };
  }, [spec, theme, height]);

  if (error) return <ChartSummary title={props.title} summary={props.summary} note="차트를 그리지 못해 요약만 보여드려요" />;
  return <div ref={host} className="a2-vega" />;
}

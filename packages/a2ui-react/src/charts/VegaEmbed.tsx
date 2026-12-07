/** Lazy chunk: the only importer of vega-embed / vega-lite. Loaded through React.lazy from VegaChart. */
import { useEffect, useRef, useState } from 'react';
import embed from 'vega-embed';
import { categoricalFor, colorsFor, type ThemeName } from '@tarry/shared/tokens';
import { ChartSummary } from './ChartFrame.js';
import { useI18n } from '../i18n.js';

const blocked = () => Promise.reject(new Error('External data cannot be loaded'));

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
  const { tx } = useI18n();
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
        if (!cancelled) setError(e instanceof Error ? e.message : 'Chart failed to render');
      });
    return () => {
      cancelled = true;
      finalize?.();
    };
  }, [spec, theme, height]);

  if (error) return <ChartSummary title={props.title} summary={props.summary} note={tx.chartSummaryOnly} />;
  return <div ref={host} className="a2-vega" />;
}

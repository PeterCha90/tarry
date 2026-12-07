import { lazy, Suspense, useMemo } from 'react';
import type { ComponentOf } from '@tarry/a2ui';
import { MAX_CHART_ROWS } from '@tarry/a2ui';
import { useEnv } from '../env.js';
import { UiSkeleton } from '../ui.js';
import { ChartFrame, ChartSummary, heightPx } from './ChartFrame.js';
import { dictionaries, useI18n, type Language } from '../i18n.js';

// vega + vega-lite are large: they load only when a VegaChart is actually rendered.
const VegaEmbed = lazy(() => import('./VegaEmbed.js'));

/**
 * Vega-Lite specs come from an agent. Specs that would make the browser fetch anything (`url`
 * anywhere: data sources, image marks) or carry more than 500 inline rows are not drawn.
 * Returns the reason, or null when the spec is acceptable.
 */
export function vegaSpecProblem(spec: unknown, lang: Language = 'ko'): string | null {
  const tx = dictionaries[lang];
  const stack: unknown[] = [spec];
  let visited = 0;
  while (stack.length > 0) {
    const node = stack.pop();
    if (++visited > 50_000) return tx.chartTooBig;
    if (Array.isArray(node)) {
      stack.push(...node);
    } else if (typeof node === 'object' && node !== null) {
      for (const [k, v] of Object.entries(node)) {
        if (k === 'url') return tx.chartExternalUrl;
        if (k === 'values' && Array.isArray(v) && v.length > MAX_CHART_ROWS) return tx.chartTooManyRows(MAX_CHART_ROWS);
        stack.push(v);
      }
    }
  }
  return null;
}

export function VegaChart({ c }: { c: ComponentOf<'VegaChart'> }) {
  const { theme } = useEnv();
  const { lang, tx } = useI18n();
  const problem = useMemo(() => vegaSpecProblem(c.spec, lang), [c.spec, lang]);
  const h = heightPx(c.height);
  if (problem) return <ChartSummary title={c.title} summary={c.summary} note={tx.chartNotDrawn(problem)} />;
  return (
    <ChartFrame title={c.title} summary={c.summary} height={h}>
      <Suspense fallback={<UiSkeleton height={h} />}>
        <VegaEmbed spec={c.spec} theme={theme} height={h} title={c.title} summary={c.summary} />
      </Suspense>
    </ChartFrame>
  );
}

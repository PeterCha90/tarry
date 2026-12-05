import { lazy, Suspense, useMemo } from 'react';
import type { ComponentOf } from '@tarry/a2ui';
import { MAX_CHART_ROWS } from '@tarry/a2ui';
import { useEnv } from '../env.js';
import { UiSkeleton } from '../ui.js';
import { ChartFrame, ChartSummary, heightPx } from './ChartFrame.js';

// vega + vega-lite are large: they load only when a VegaChart is actually rendered.
const VegaEmbed = lazy(() => import('./VegaEmbed.js'));

/**
 * Vega-Lite specs come from an agent. Specs that would make the browser fetch anything (`url`
 * anywhere: data sources, image marks) or carry more than 500 inline rows are not drawn.
 * Returns the reason, or null when the spec is acceptable.
 */
export function vegaSpecProblem(spec: unknown): string | null {
  const stack: unknown[] = [spec];
  let visited = 0;
  while (stack.length > 0) {
    const node = stack.pop();
    if (++visited > 50_000) return '명세가 너무 커요';
    if (Array.isArray(node)) {
      stack.push(...node);
    } else if (typeof node === 'object' && node !== null) {
      for (const [k, v] of Object.entries(node)) {
        if (k === 'url') return '외부 주소에서 데이터를 불러오는 명세는 그리지 않아요';
        if (k === 'values' && Array.isArray(v) && v.length > MAX_CHART_ROWS) return `데이터가 ${MAX_CHART_ROWS}행을 넘어요`;
        stack.push(v);
      }
    }
  }
  return null;
}

export function VegaChart({ c }: { c: ComponentOf<'VegaChart'> }) {
  const { theme } = useEnv();
  const problem = useMemo(() => vegaSpecProblem(c.spec), [c.spec]);
  const h = heightPx(c.height);
  if (problem) return <ChartSummary title={c.title} summary={c.summary} note={`차트를 그리지 않았어요: ${problem}`} />;
  return (
    <ChartFrame title={c.title} summary={c.summary} height={h}>
      <Suspense fallback={<UiSkeleton height={h} />}>
        <VegaEmbed spec={c.spec} theme={theme} height={h} title={c.title} summary={c.summary} />
      </Suspense>
    </ChartFrame>
  );
}

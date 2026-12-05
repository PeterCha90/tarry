import { act, render, screen, waitFor } from '@testing-library/react';
import { categoricalColor, categoricalLight, sequentialLight } from '@tarry/shared/tokens';
import { describe, expect, it, vi } from 'vitest';
import { ChartSummary } from './charts/ChartFrame.js';
import { heatmapCells, histogramBins, numericRows, pieSlices, timelineSpan, toNumber } from './charts/data.js';
import { vegaSpecProblem } from './charts/VegaChart.js';
import { paletteColors, themeVars } from './theme.js';
import { renderComponent } from './test/helpers.js';
import { samples } from './test/samples.js';

const rows = [
  { k: '월', v: 3, w: 1 },
  { k: '화', v: 5, w: 2 },
  { k: '수', v: 2, w: 4 },
];
const common = { title: '이번 주 완료', summary: '화요일에 가장 많이 끝냈어요.' };

describe('chart accessibility', () => {
  const kinds: Array<[string, Record<string, unknown>]> = [
    ['LineChart', { x: 'k', series: [{ key: 'v', label: '완료' }], data: rows }],
    ['AreaChart', { x: 'k', series: [{ key: 'v', label: '완료' }], data: rows }],
    ['BarChart', { x: 'k', series: [{ key: 'v', label: '완료' }], data: rows }],
    ['PieChart', { label: 'k', value: 'v', data: rows }],
    ['ScatterChart', { x: 'v', y: 'w', data: rows }],
    ['Histogram', { value: 'v', data: rows }],
    ['ComboChart', { x: 'k', bars: [{ key: 'v', label: '완료' }], lines: [{ key: 'w', label: '선' }], data: rows }],
    ['ProgressRing', { value: 70, label: '목표' }],
    ['CalendarHeatmap', { date: 'd', value: 'v', range: 'week', data: [{ d: '2026-12-01', v: 2 }] }],
    ['TimelineChart', { items: [{ label: '작업', start: '2026-12-01T00:00:00Z', end: '2026-12-03T00:00:00Z' }] }],
  ];

  it.each(kinds)('%s is one labelled image with its summary shown as text', (name, props) => {
    renderComponent({ component: name, ...common, ...props });
    const img = screen.getByRole('img', { name: common.title });
    expect(img).toHaveAccessibleDescription(common.summary);
    expect(screen.getByText(common.summary)).toBeVisible();
  });

  it('Sparkline is labelled with title and summary', () => {
    renderComponent({ component: 'Sparkline', title: '추세', summary: '올라가는 중', values: [1, 2, 3] });
    expect(screen.getByRole('img', { name: '추세. 올라가는 중' })).toBeInTheDocument();
  });

  it('draws real SVG for Recharts types (not just a placeholder)', () => {
    const { container } = renderComponent({ component: 'BarChart', ...common, x: 'k', series: [{ key: 'v', label: '완료' }], data: rows });
    expect(container.querySelector('svg.recharts-surface')).not.toBeNull();
    expect(container.querySelectorAll('.recharts-bar-rectangle').length).toBe(3);
  });

  it('draws bars from tokens, never from agent colors', () => {
    const { container } = renderComponent({
      component: 'BarChart',
      ...common,
      x: 'k',
      series: [{ key: 'v', label: 'A' }, { key: 'w', label: 'B' }],
      data: rows,
    });
    const fills = new Set([...container.querySelectorAll('.recharts-bar-rectangle path')].map((p) => p.getAttribute('fill')));
    expect(fills).toEqual(new Set([categoricalLight[0], categoricalLight[1]]));
  });

  it('shows the text summary instead of an empty chart when there is no data', () => {
    renderComponent({ component: 'LineChart', ...common, x: 'k', series: [{ key: 'v', label: '완료' }], data: [] });
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText(common.summary)).toBeInTheDocument();
    expect(screen.getByText('표시할 데이터가 없어요')).toBeInTheDocument();
  });

  it('reads bound chart data and redraws when it changes', () => {
    const { store, container } = renderComponent(
      { component: 'BarChart', ...common, x: 'k', series: [{ key: 'v', label: '완료' }], data: { path: '/rows' } },
      [],
      { rows },
    );
    expect(container.querySelectorAll('.recharts-bar-rectangle').length).toBe(3);
    act(() => {
      store.setData('s1', '/rows', rows.slice(0, 1));
    });
    expect(container.querySelectorAll('.recharts-bar-rectangle').length).toBe(1);
  });

  it('ProgressRing shows the percentage and clamps a bound value that is out of range', () => {
    const { store } = renderComponent({ component: 'ProgressRing', ...common, value: { path: '/p' }, label: '목표' }, [], { p: 42 });
    expect(screen.getByText('42%')).toBeInTheDocument();
    act(() => {
      store.setData('s1', '/p', 140);
    });
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('PieChart shows donut center text', () => {
    renderComponent({ component: 'PieChart', ...common, label: 'k', value: 'v', data: rows, donut: true, centerText: '10개' });
    expect(screen.getByText('10개')).toBeInTheDocument();
  });

  it('StatTile shows value, delta and group layout', () => {
    renderComponent(
      { component: 'StatGroup', tiles: ['t1', 't2'] },
      [
        { id: 't1', component: 'StatTile', label: '완료', value: 1234, delta: '+12%', deltaTone: 'success' },
        { id: 't2', component: 'StatTile', label: '남음', value: { path: '/left' } },
      ],
      { left: 7 },
    );
    expect(screen.getByText('1,234')).toBeInTheDocument();
    expect(screen.getByText('+12%')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByRole('group')).toBeInTheDocument();
  });
});

describe('ChartSummary', () => {
  it('renders title and summary as plain text', () => {
    render(<ChartSummary title="제목" summary="요약 문장" note="그릴 수 없어요" />);
    expect(screen.getByText('제목')).toBeInTheDocument();
    expect(screen.getByText('요약 문장')).toBeInTheDocument();
    expect(screen.getByText('그릴 수 없어요')).toBeInTheDocument();
  });
});

describe('VegaChart', () => {
  const vega = samples.VegaChart;

  it('lazy loads vega-embed, draws with actions off and a refusing loader, then cleans up', async () => {
    const finalize = vi.fn();
    const embed = vi.fn().mockResolvedValue({ finalize });
    vi.resetModules();
    vi.doMock('vega-embed', () => ({ default: embed }));
    const { renderComponent: rc } = await import('./test/helpers.js');
    const { unmount } = rc({ component: 'VegaChart', ...vega });
    expect(screen.getByText('요약')).toBeInTheDocument(); // summary is visible before the chunk loads
    await waitFor(() => expect(embed).toHaveBeenCalledTimes(1));
    const [el, spec, opts] = embed.mock.calls[0]!;
    expect(el).toBeInstanceOf(HTMLElement);
    expect(spec).toMatchObject({ mark: 'bar', width: 'container' });
    expect(opts).toMatchObject({ actions: false, mode: 'vega-lite', renderer: 'svg' });
    await expect(opts.loader.load('https://evil.test/data.json')).rejects.toThrow();
    await expect(opts.loader.http('https://evil.test/data.json')).rejects.toThrow();
    unmount();
    await waitFor(() => expect(finalize).toHaveBeenCalled());
    vi.doUnmock('vega-embed');
    vi.resetModules();
  });

  it('falls back to the summary when the spec cannot be drawn', async () => {
    const embed = vi.fn().mockRejectedValue(new Error('boom'));
    vi.resetModules();
    vi.doMock('vega-embed', () => ({ default: embed }));
    const { renderComponent: rc } = await import('./test/helpers.js');
    rc({ component: 'VegaChart', ...vega });
    expect(await screen.findByText('차트를 그리지 못해 요약만 보여드려요')).toBeInTheDocument();
    vi.doUnmock('vega-embed');
    vi.resetModules();
  });

  it('does not draw specs that fetch external data', () => {
    renderComponent({ component: 'VegaChart', title: 't', summary: '요약만', spec: { data: { url: 'https://evil.test/x.json' }, mark: 'bar' } });
    expect(screen.getByText('요약만')).toBeInTheDocument();
    expect(screen.getByText(/외부 주소/)).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('vegaSpecProblem flags url keys anywhere and oversized inline data', () => {
    expect(vegaSpecProblem({ mark: 'bar', data: { values: [{ a: 1 }] } })).toBeNull();
    expect(vegaSpecProblem({ layer: [{ mark: { type: 'image', url: 'https://x' } }] })).toMatch(/외부/);
    expect(vegaSpecProblem({ data: { values: Array.from({ length: 501 }, () => ({})) } })).toMatch(/500/);
  });
});

describe('chart data shaping', () => {
  it('toNumber coerces numeric strings only', () => {
    expect(toNumber('3.5')).toBe(3.5);
    expect(toNumber(' ')).toBeNull();
    expect(toNumber('x')).toBeNull();
    expect(toNumber(Number.NaN)).toBeNull();
    expect(toNumber(null)).toBeNull();
  });

  it('numericRows nulls bad cells without touching other keys', () => {
    expect(numericRows([{ a: '1', b: 'x', c: 'keep' }], ['a', 'b'])).toEqual([{ a: 1, b: null, c: 'keep' }]);
  });

  it('pieSlices keeps at most 6 slices and folds the rest into 기타', () => {
    const data = Array.from({ length: 9 }, (_, i) => ({ n: `s${i}`, v: i + 1 }));
    const slices = pieSlices(data, 'n', 'v');
    expect(slices).toHaveLength(6);
    expect(slices.slice(0, 5).map((s) => s.value)).toEqual([9, 8, 7, 6, 5]);
    expect(slices[5]).toEqual({ name: '기타', value: 1 + 2 + 3 + 4 });
    expect(pieSlices([{ n: 'a', v: 0 }, { n: 'b', v: -2 }, { n: 'c', v: 'x' }], 'n', 'v')).toEqual([]);
    expect(pieSlices(data.slice(0, 3), 'n', 'v')).toHaveLength(3);
  });

  it('histogramBins counts every value exactly once, including the max', () => {
    const data = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => ({ v }));
    const bins = histogramBins(data, 'v', 5);
    expect(bins).toHaveLength(5);
    expect(bins.reduce((s, b) => s + b.count, 0)).toBe(11);
    expect(bins[4]!.count).toBeGreaterThan(0);
    expect(histogramBins([{ v: 4 }, { v: 4 }], 'v')).toEqual([{ label: '4', from: 4, to: 4, count: 2 }]);
    expect(histogramBins([], 'v')).toEqual([]);
    expect(histogramBins(data, 'v', 999)).toHaveLength(30);
  });

  it('heatmapCells sums per day and lays out week columns', () => {
    const data = [
      { d: '2026-12-02', v: 1 },
      { d: '2026-12-02', v: 2 },
      { d: '2026-12-05', v: 4 },
    ];
    const r = heatmapCells(data, 'd', 'v', 'week', new Date(2026, 11, 20));
    expect(r.cells).toHaveLength(7);
    expect(r.cells.at(-1)!.key).toBe('2026-12-05'); // ends at the latest date in the data
    expect(r.max).toBe(4);
    expect(r.cells.find((c) => c.key === '2026-12-02')!.value).toBe(3);
    expect(r.cells.every((c) => c.row >= 0 && c.row <= 6)).toBe(true);
    expect(heatmapCells(data, 'd', 'v', 'year', new Date()).cells).toHaveLength(365);
    expect(heatmapCells([], 'd', 'v', 'month', new Date(2026, 0, 31)).cells.at(-1)!.key).toBe('2026-01-31');
  });

  it('timelineSpan drops bad items and returns the overall span', () => {
    const r = timelineSpan([
      { label: 'ok', start: '2026-12-01T00:00:00Z', end: '2026-12-02T00:00:00Z' },
      { label: 'reversed', start: '2026-12-03T00:00:00Z', end: '2026-12-02T00:00:00Z' },
      { label: 'bad', start: 'nope', end: 'nope' },
    ]);
    expect(r.items.map((i) => i.label)).toEqual(['ok']);
    expect(r.max - r.min).toBe(86_400_000);
  });
});

describe('theme tokens', () => {
  it('assigns categorical colors in order and wraps after 10', () => {
    const c = paletteColors(12, 'categorical', 'light');
    expect(c[0]).toBe(categoricalLight[0]);
    expect(c[10]).toBe(categoricalColor(10, 'light'));
    expect(c[10]).toBe(c[0]);
  });

  it('sequential palettes stay within one hue ramp, diverging spreads over its ramp', () => {
    const seq = paletteColors(4, 'sequential', 'light');
    for (const color of seq) expect(sequentialLight.orange).toContain(color);
    expect(new Set(seq).size).toBeGreaterThan(1);
    const div = paletteColors(3, 'diverging', 'dark');
    expect(new Set(div).size).toBe(3);
  });

  it('light and dark themes produce different variables', () => {
    expect((themeVars('light') as Record<string, string>)['--a2-bg']).not.toBe((themeVars('dark') as Record<string, string>)['--a2-bg']);
    expect((themeVars('dark') as Record<string, string>)['--a2-tone-danger-solid']).toBeTruthy();
  });
});

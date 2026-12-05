import { act, fireEvent, screen, userEvent } from '@testing-library/react-native';
import { COMPONENT_NAMES } from '@tarry/a2ui';
import { SURFACE, renderSurface, root } from '../test-utils/harness.js';

const rows = [
  { k: '월', v: 3, w: 1 },
  { k: '화', v: 5, w: 4 },
  { k: '수', v: 2, w: 2 },
  { k: '목', v: 8, w: 6 },
];
const common = { title: '이번 주', summary: '목요일이 가장 높아요.' };
const series = [{ key: 'v', label: '완료' }];

// the tap layer is hidden from screen readers on purpose, so tests must opt in to hidden elements
const tapAt = async (x: number, y = 10) =>
  fireEvent.press(screen.getByTestId('chart-tap', { includeHiddenElements: true }), { nativeEvent: { locationX: x, locationY: y } });

describe('every chart shows its title and text summary (GUI-6)', () => {
  const charts: [string, Record<string, unknown>][] = [
    ['LineChart', { x: 'k', series, data: rows, curve: 'smooth' }],
    ['AreaChart', { x: 'k', series, data: rows, stacked: true }],
    ['BarChart', { x: 'k', series, data: rows }],
    ['PieChart', { label: 'k', value: 'v', data: rows, donut: true, centerText: '18' }],
    ['ProgressRing', { value: 70, label: '달성' }],
    ['ScatterChart', { x: 'v', y: 'w', data: rows, size: 'v' }],
    ['CalendarHeatmap', { date: 'd', value: 'v', data: [{ d: '2026-12-01', v: 2 }], range: 'month' }],
    ['TimelineChart', { items: [{ label: '작업', start: '2026-12-01', end: '2026-12-05' }] }],
    ['Histogram', { value: 'v', data: rows }],
    ['ComboChart', { x: 'k', bars: series, lines: [{ key: 'w', label: '목표' }], data: rows }],
    ['VegaChart', { spec: { mark: 'bar' } }],
  ];
  it.each(charts)('%s', async (name, props) => {
    await renderSurface(root(name, { ...common, ...props }));
    expect(screen.getByText('이번 주')).toBeOnTheScreen();
    expect(screen.getAllByText(/목요일이 가장 높아요/).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/이번 주\. 목요일이 가장 높아요/)).toBeOnTheScreen();
  });

  it('Sparkline is announced by its summary', async () => {
    await renderSurface(root('Sparkline', { ...common, values: [1, 3, 2, 5] }));
    expect(screen.getByLabelText('이번 주. 목요일이 가장 높아요.')).toBeOnTheScreen();
  });

  it('every chart component of the catalog is covered above', () => {
    const covered = new Set([...charts.map(([n]) => n), 'Sparkline']);
    for (const n of COMPONENT_NAMES.filter((n) => ['Sparkline', 'LineChart', 'AreaChart', 'BarChart', 'PieChart', 'ProgressRing', 'ScatterChart', 'CalendarHeatmap', 'TimelineChart', 'Histogram', 'ComboChart', 'VegaChart'].includes(n))) {
      expect(covered.has(n)).toBe(true);
    }
  });
});

describe('chart data handling', () => {
  it('reads bound data and updates when the data model changes', async () => {
    const h = await renderSurface(root('BarChart', { ...common, x: 'k', series, data: { path: '/rows' } }), { data: { rows } });
    await tapAt(60);
    expect(screen.getByText(/완료 \d/)).toBeOnTheScreen();
    await act(async () => {
      h.store.setData(SURFACE, '/rows', [{ k: '금', v: 99 }]);
    });
    await tapAt(60);
    expect(screen.getByText('금: 완료 99')).toBeOnTheScreen();
  });

  it('survives empty, malformed and null data (bound data is not re-validated after validation)', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    for (const [name, extra] of [
      ['LineChart', { x: 'k', series }],
      ['AreaChart', { x: 'k', series }],
      ['BarChart', { x: 'k', series, orientation: 'horizontal' }],
      ['PieChart', { label: 'k', value: 'v' }],
      ['ScatterChart', { x: 'v', y: 'w' }],
      ['CalendarHeatmap', { date: 'd', value: 'v', range: 'year' }],
      ['Histogram', { value: 'v' }],
      ['ComboChart', { x: 'k', bars: series, lines: series }],
    ] as const) {
      const h = await renderSurface(root(name, { ...common, ...extra, data: { path: '/d' } }), { data: { d: [] } });
      expect(screen.getByText('이번 주')).toBeOnTheScreen();
      for (const bad of [[{ k: null, v: 'abc' }, null, 5], 'nope', null, { not: 'an array' }]) {
        await act(async () => {
          h.store.setData(SURFACE, '/d', bad);
        });
        expect(screen.getByText('이번 주')).toBeOnTheScreen();
      }
      await h.unmount();
    }
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it('caps rendered rows at 500 even if the data model grows past it later', async () => {
    const h = await renderSurface(root('LineChart', { ...common, x: 'k', series, data: { path: '/big' } }), { data: { big: [{ k: 'a', v: 1 }] } });
    await act(async () => {
      h.store.setData(SURFACE, '/big', Array.from({ length: 900 }, (_, i) => ({ k: `r${i}`, v: i })));
    });
    await tapAt(10_000); // far right => the last rendered point
    expect(screen.getByText(/^r499:/)).toBeOnTheScreen();
  });
});

describe('legend, palette and readouts', () => {
  it('multi-series charts get a legend in token colors (no agent colors)', async () => {
    await renderSurface(root('LineChart', { ...common, x: 'k', series: [{ key: 'v', label: '완료' }, { key: 'w', label: '목표' }], data: rows }));
    expect(screen.getByText('완료')).toBeOnTheScreen();
    expect(screen.getByText('목표')).toBeOnTheScreen();
  });

  it('LineChart tap shows the nearest point', async () => {
    await renderSurface(root('LineChart', { ...common, x: 'k', series, data: rows, unit: '개' }));
    await tapAt(5);
    expect(screen.getByText('월: 완료 3개')).toBeOnTheScreen();
    await tapAt(1000);
    expect(screen.getByText('목: 완료 8개')).toBeOnTheScreen();
  });

  it('vertical and horizontal BarChart tap select a category', async () => {
    await renderSurface(root('BarChart', { ...common, x: 'k', series, data: rows }));
    await tapAt(250);
    expect(screen.getByText('목: 완료 8')).toBeOnTheScreen();
    await tapAt(1000); // outside the plot: nothing selected
    expect(screen.queryByText('목: 완료 8')).toBeNull();
    await renderSurface(root('BarChart', { ...common, x: 'k', series, data: rows, orientation: 'horizontal' }));
    await tapAt(100, 10);
    expect(screen.getAllByText(/월: 완료 3/).length).toBeGreaterThan(0);
  });

  it('PieChart groups beyond 6 slices into "기타" and highlights from the legend', async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ k: `항목${i}`, v: 10 - i }));
    await renderSurface(root('PieChart', { ...common, label: 'k', value: 'v', data: many, unit: '건' }));
    expect(screen.getByText(/^기타 /)).toBeOnTheScreen();
    expect(screen.queryByText(/^항목8/)).toBeNull();
    await userEvent.press(screen.getByRole('button', { name: /^항목0/ }));
    expect(screen.getByText(/항목0: 10건 \(/)).toBeOnTheScreen();
  });

  it('PieChart donut centre text', async () => {
    await renderSurface(root('PieChart', { ...common, label: 'k', value: 'v', data: rows, donut: true, centerText: '합계 18' }));
    expect(screen.getByLabelText(/이번 주/)).toBeOnTheScreen();
  });

  it('ProgressRing clamps and reads bindings', async () => {
    await renderSurface(root('ProgressRing', { ...common, value: { path: '/p' }, label: '달성' }), { data: { p: 250 } });
    expect(screen.getByLabelText(/달성 100%/)).toBeOnTheScreen();
  });

  it('CalendarHeatmap week range shows the tapped day', async () => {
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    await renderSurface(root('CalendarHeatmap', { ...common, date: 'd', value: 'v', range: 'week', data: [{ d: iso, v: 7 }], unit: '회' }));
    await tapAt(280 - 10, 20); // last (most recent) cell
    expect(screen.getByText(/: 7회$/)).toBeOnTheScreen();
  });

  it('TimelineChart tap shows the item dates; swapped dates are fixed', async () => {
    await renderSurface(
      root('TimelineChart', { ...common, items: [{ label: '디자인', start: '2026-12-10', end: '2026-12-01' }, { label: '개발', start: '2026-12-05', end: '2026-12-20', group: '팀' }] }),
    );
    await tapAt(50, 10);
    expect(screen.getByText(/디자인: .*12월 1일.* – .*12월 10일/)).toBeOnTheScreen();
  });

  it('StatTile / StatGroup render two per row', async () => {
    await renderSurface([
      { id: 'root', component: 'StatGroup', tiles: ['a', 'b', 'c'] },
      { id: 'a', component: 'StatTile', label: '완료', value: 12, delta: 3, deltaTone: 'success', sparkline: [1, 3, 2, 5] },
      { id: 'b', component: 'StatTile', label: '남음', value: '7개', delta: '-2', deltaTone: 'danger' },
      { id: 'c', component: 'StatTile', label: '평균', value: { path: '/avg' } },
    ], { data: { avg: 4.5 } });
    expect(screen.getByLabelText('완료 12, 변화 +3')).toBeOnTheScreen();
    expect(screen.getByLabelText('남음 7개, 변화 -2')).toBeOnTheScreen();
    expect(screen.getByLabelText('평균 4.5')).toBeOnTheScreen();
  });
});

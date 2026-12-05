import { categoricalLight, categoricalDark } from '@tarry/shared/tokens';
import { barExtents } from './cartesian.js';
import { xLabelOf } from './cartesian.js';
import { capRows } from './frame.js';
import { heatmapDays } from './other.js';
import {
  areaPath,
  arcPath,
  groupSlices,
  histogramBins,
  intensityColor,
  linear,
  linePath,
  niceScale,
  seriesColors,
  thinIndices,
  toNumber,
} from './geometry.js';

describe('toNumber', () => {
  it('accepts finite numbers and numeric strings only', () => {
    expect(toNumber(3)).toBe(3);
    expect(toNumber('1,200')).toBe(1200);
    expect(toNumber('')).toBeNull();
    expect(toNumber('abc')).toBeNull();
    expect(toNumber(NaN)).toBeNull();
    expect(toNumber(Infinity)).toBeNull();
    expect(toNumber(null)).toBeNull();
    expect(toNumber({})).toBeNull();
  });
});

describe('niceScale', () => {
  it('rounds the domain outwards to 1/2/5 steps', () => {
    expect(niceScale(0, 7, 4)).toEqual({ min: 0, max: 8, ticks: [0, 2, 4, 6, 8] });
    expect(niceScale(0, 100, 4)).toMatchObject({ min: 0, max: 100 });
    expect(niceScale(3, 97, 4).min).toBe(0);
  });
  it('handles flat and degenerate data', () => {
    expect(niceScale(5, 5).ticks.length).toBeGreaterThan(1);
    expect(niceScale(0, 0).max).toBeGreaterThan(0);
    expect(niceScale(NaN, 3).max).toBeGreaterThan(0);
  });
  it('supports negative ranges', () => {
    const s = niceScale(-30, 10, 4);
    expect(s.min).toBeLessThanOrEqual(-30);
    expect(s.max).toBeGreaterThanOrEqual(10);
    expect(s.ticks).toContain(0);
  });
  it('avoids float noise in ticks', () => {
    expect(niceScale(0, 0.5, 5).ticks).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5]);
  });
});

describe('linear', () => {
  it('maps domain to range and survives an empty domain', () => {
    const f = linear(0, 10, 100, 0);
    expect(f(0)).toBe(100);
    expect(f(10)).toBe(0);
    expect(f(5)).toBe(50);
    expect(linear(3, 3, 0, 10)(3)).toBe(5);
  });
});

describe('paths', () => {
  const pts = [{ x: 0, y: 10 }, { x: 10, y: 0 }, { x: 20, y: 5 }];
  it('linePath linear', () => {
    expect(linePath(pts)).toBe('M0 10 L10 0 L20 5');
    expect(linePath([])).toBe('');
    expect(linePath([pts[0]!])).toBe('M0 10');
  });
  it('smooth curves go through the points and never overshoot (monotone)', () => {
    const d = linePath(pts, true);
    expect(d.startsWith('M0 10 C')).toBe(true);
    expect(d.endsWith('20 5')).toBe(true);
    // the peak point (10, 0) is a local extremum: control points next to it are flat
    const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    for (const y of nums.filter((_, i) => i % 2 === 1)) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(10);
    }
  });
  it('two-point smooth falls back to a straight line', () => {
    expect(linePath(pts.slice(0, 2), true)).toBe('M0 10 L10 0');
  });
  it('areaPath closes the shape', () => {
    const d = areaPath(pts, pts.map((p) => ({ x: p.x, y: 50 })));
    expect(d.endsWith('Z')).toBe(true);
    expect(d).toContain('L20 50');
    expect(areaPath([], [])).toBe('');
  });
  it('arcPath: pie slice, donut slice and full circle do not produce NaN', () => {
    for (const d of [arcPath(50, 50, 40, 0, 0, Math.PI / 2), arcPath(50, 50, 40, 24, 0, Math.PI), arcPath(50, 50, 40, 0, 0, Math.PI * 2)]) {
      expect(d).not.toContain('NaN');
      expect(d.startsWith('M')).toBe(true);
    }
    expect(arcPath(50, 50, 40, 0, 0, Math.PI * 1.5)).toContain(' 0 1 1 '); // large-arc flag
  });
});

describe('groupSlices', () => {
  it('keeps at most 6 slices, the rest become "기타"', () => {
    const items = Array.from({ length: 9 }, (_, i) => ({ label: `L${i}`, value: 10 - i }));
    const out = groupSlices(items, 6);
    expect(out).toHaveLength(6);
    expect(out.at(-1)).toEqual({ label: '기타', value: 5 + 4 + 3 + 2 });
    expect(out[0]).toEqual({ label: 'L0', value: 10 });
  });
  it('drops non-positive values and leaves small sets alone', () => {
    expect(groupSlices([{ label: 'a', value: 0 }, { label: 'b', value: -2 }, { label: 'c', value: 3 }])).toEqual([{ label: 'c', value: 3 }]);
  });
});

describe('histogramBins', () => {
  it('counts every value exactly once, including the maximum', () => {
    const vals = [1, 2, 2, 3, 9, 10];
    const bins = histogramBins(vals, 3);
    expect(bins.reduce((s, b) => s + b.count, 0)).toBe(vals.length);
    expect(bins).toHaveLength(3);
    expect(bins[2]!.count).toBe(2); // 9 and 10
    expect(bins[0]!.start).toBe(1);
    expect(bins[2]!.end).toBe(10);
  });
  it('one distinct value => one bin; no values => none', () => {
    expect(histogramBins([4, 4, 4], 10)).toEqual([{ start: 4, end: 4, count: 3 }]);
    expect(histogramBins([], 10)).toEqual([]);
  });
});

describe('thinIndices', () => {
  it('always keeps first and last and spaces labels', () => {
    expect(thinIndices(5, 400, 48)).toEqual([0, 1, 2, 3, 4]);
    const idx = thinIndices(100, 300, 50);
    expect(idx[0]).toBe(0);
    expect(idx.at(-1)).toBe(99);
    expect(idx.length).toBeLessThanOrEqual(7);
    for (let i = 1; i < idx.length; i++) expect(idx[i]! - idx[i - 1]!).toBeGreaterThan(0);
  });
  it('empty and tiny inputs', () => {
    expect(thinIndices(0, 100, 50)).toEqual([]);
    expect(thinIndices(1, 100, 50)).toEqual([0]);
  });
});

describe('seriesColors (GUI-7: renderer assigns colors from tokens)', () => {
  it('categorical walks the 10-color palette in order and wraps', () => {
    expect(seriesColors(3, 'categorical', 'light')).toEqual(categoricalLight.slice(0, 3));
    expect(seriesColors(2, undefined, 'dark')).toEqual(categoricalDark.slice(0, 2));
    const twelve = seriesColors(12, 'categorical', 'light');
    expect(twelve[10]).toBe(categoricalLight[0]);
  });
  it('sequential uses one ramp, diverging picks from the diverging ramp', () => {
    const seq = seriesColors(3, 'sequential', 'light');
    expect(new Set(seq).size).toBe(3);
    expect(seriesColors(1, 'sequential', 'light')).toHaveLength(1);
    const div = seriesColors(2, 'diverging', 'light');
    expect(div).toHaveLength(2);
    expect(seriesColors(8, 'sequential', 'light')).toHaveLength(8); // falls back to categorical
  });
  it('intensityColor clamps', () => {
    expect(intensityColor(-1, undefined, 'light')).toBe(intensityColor(0, undefined, 'light'));
    expect(intensityColor(5, undefined, 'light')).toBe(intensityColor(1, undefined, 'light'));
    expect(intensityColor(0.5, 'diverging', 'dark')).toBeTruthy();
  });
});

describe('barExtents', () => {
  it('grouped: every bar starts at zero', () => {
    expect(barExtents([[3, -2], [1, 4]], 'grouped')).toEqual([[[0, 3], [-2, 0]], [[0, 1], [0, 4]]]);
  });
  it('stacked: positives and negatives stack separately', () => {
    expect(barExtents([[3, -2], [1, -1]], 'stacked')).toEqual([[[0, 3], [-2, 0]], [[3, 4], [-3, -2]]]);
  });
  it('null counts as zero', () => {
    expect(barExtents([[null, 2]], 'stacked')).toEqual([[[0, 0], [0, 2]]]);
  });
});

describe('misc chart helpers', () => {
  it('xLabelOf shortens ISO dates only', () => {
    expect(xLabelOf('2026-12-05')).toBe('12/5');
    expect(xLabelOf('2026-12-05T09:00:00Z')).toBe('12/5');
    expect(xLabelOf('업무')).toBe('업무');
    expect(xLabelOf(7)).toBe('7');
    expect(xLabelOf(null)).toBe('');
  });
  it('capRows enforces the 500-row cap (GUI-6) and drops non-objects', () => {
    const many = Array.from({ length: 800 }, (_, i) => ({ i }));
    expect(capRows(many)).toHaveLength(500);
    expect(capRows([1, 'a', null, [1], { a: 1 }])).toEqual([{ a: 1 }]);
    expect(capRows('nope')).toEqual([]);
  });
  it('heatmapDays lays out week / month / year', () => {
    const end = new Date(2026, 11, 15); // Tue Dec 15 2026
    const week = heatmapDays('week', end);
    expect(week).toHaveLength(1);
    expect(week[0]).toHaveLength(7);
    expect(week[0]![6]!.getDate()).toBe(15);
    const month = heatmapDays('month', end);
    expect(month.every((w) => w.length === 7)).toBe(true);
    expect(month[0]![0]!.getDay()).toBe(0);
    const year = heatmapDays('year', end);
    expect(year).toHaveLength(53);
    expect(year[0]![0]!.getDay()).toBe(0);
    expect(year.at(-1)!.some((d) => d.getDate() === 15 && d.getMonth() === 11)).toBe(true);
  });
});

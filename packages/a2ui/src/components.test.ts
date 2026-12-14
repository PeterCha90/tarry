import { describe, expect, it } from 'vitest';
import { CHART_COMPONENTS, COMPONENT_NAMES, componentSchemas, isComponentName } from './components.js';
import { GOV_CARRIERS, MOBILE_UNSUPPORTED } from './components.js';
import { comp, samples } from './samples.test-util.js';

describe('catalog coverage', () => {
  it('has all 95 UI-CATALOG components', () => {
    expect(COMPONENT_NAMES).toHaveLength(95);
    expect(new Set(COMPONENT_NAMES).size).toBe(COMPONENT_NAMES.length);
    expect(Object.keys(samples).sort()).toEqual([...COMPONENT_NAMES].sort());
  });

  it.each(COMPONENT_NAMES)('%s accepts its valid sample', (name) => {
    const r = componentSchemas[name].safeParse(comp(name));
    expect(r.error?.issues ?? []).toEqual([]);
    expect(r.success).toBe(true);
  });

  it.each(COMPONENT_NAMES)('%s rejects unknown / color props', (name) => {
    expect(componentSchemas[name].safeParse(comp(name, 'c', { color: 'red' })).success).toBe(false);
    expect(componentSchemas[name].safeParse(comp(name, 'c', { backgroundColor: '#fff' })).success).toBe(false);
    expect(componentSchemas[name].safeParse(comp(name, 'c', { style: { x: 1 } })).success).toBe(false);
  });

  it.each(COMPONENT_NAMES)('%s requires an id and the right component name', (name) => {
    const { id: _id, ...noId } = comp(name);
    expect(componentSchemas[name].safeParse(noId).success).toBe(false);
    expect(componentSchemas[name].safeParse({ ...comp(name), component: 'Nope' }).success).toBe(false);
  });

  it('isComponentName', () => {
    expect(isComponentName('Button')).toBe(true);
    expect(isComponentName('toString')).toBe(false);
    expect(isComponentName(3)).toBe(false);
  });
});

describe('charts (GUI-6)', () => {
  it.each([...CHART_COMPONENTS])('%s requires title and summary', (name) => {
    for (const missing of ['title', 'summary']) {
      const c: Record<string, unknown> = comp(name);
      delete c[missing];
      expect(componentSchemas[name].safeParse(c).success, `${name} without ${missing}`).toBe(false);
      expect(componentSchemas[name].safeParse({ ...c, [missing]: '' }).success).toBe(false);
    }
  });

  const manyRows = (n: number) => Array.from({ length: n }, (_, i) => ({ k: String(i), v: i }));
  it('allows exactly 500 rows and rejects 501', () => {
    expect(componentSchemas.BarChart.safeParse(comp('BarChart', 'c', { data: manyRows(500) })).success).toBe(true);
    expect(componentSchemas.BarChart.safeParse(comp('BarChart', 'c', { data: manyRows(501) })).success).toBe(false);
    expect(componentSchemas.Table.safeParse(comp('Table', 'c', { rows: manyRows(501) })).success).toBe(false);
  });
  it('accepts a bound data path', () => {
    expect(componentSchemas.LineChart.safeParse(comp('LineChart', 'c', { data: { path: '/d' } })).success).toBe(true);
  });
  it('has no color / palette-color props; palette is a kind enum only', () => {
    expect(componentSchemas.BarChart.safeParse(comp('BarChart', 'c', { palette: 'sequential' })).success).toBe(true);
    expect(componentSchemas.BarChart.safeParse(comp('BarChart', 'c', { palette: '#ff0000' })).success).toBe(false);
    expect(componentSchemas.BarChart.safeParse(comp('BarChart', 'c', { colors: ['#f00'] })).success).toBe(false);
  });
  it('limits series to 10', () => {
    const s = Array.from({ length: 11 }, (_, i) => ({ key: `k${i}`, label: 'x' }));
    expect(componentSchemas.LineChart.safeParse(comp('LineChart', 'c', { series: s })).success).toBe(false);
  });
});

describe('specific props', () => {
  it('Image needs alt and https src', () => {
    expect(componentSchemas.Image.safeParse(comp('Image', 'c', { alt: '' })).success).toBe(false);
    expect(componentSchemas.Image.safeParse(comp('Image', 'c', { src: 'http://x.com/a.png' })).success).toBe(false);
    expect(componentSchemas.Image.safeParse(comp('Image', 'c', { aspect: '2:1' })).success).toBe(false);
  });
  it('Icon only accepts allow-listed names', () => {
    expect(componentSchemas.Icon.safeParse(comp('Icon', 'c', { name: 'rocket-launcher' })).success).toBe(false);
  });
  it('IconButton needs a label', () => {
    expect(componentSchemas.IconButton.safeParse(comp('IconButton', 'c', { label: '' })).success).toBe(false);
  });
  it('Timer needs exactly one of until/since', () => {
    expect(componentSchemas.Timer.safeParse({ id: 't', component: 'Timer' }).success).toBe(false);
    expect(
      componentSchemas.Timer.safeParse({ id: 't', component: 'Timer', until: '2026-12-05T09:00:00Z', since: '2026-12-05T09:00:00Z' }).success,
    ).toBe(false);
    expect(componentSchemas.Timer.safeParse({ id: 't', component: 'Timer', since: '2026-12-05T09:00:00Z' }).success).toBe(true);
  });
  it('bounds', () => {
    expect(componentSchemas.Grid.safeParse(comp('Grid', 'c', { columns: 5 })).success).toBe(false);
    expect(componentSchemas.Heading.safeParse(comp('Heading', 'c', { level: 5 })).success).toBe(false);
    expect(componentSchemas.Skeleton.safeParse(comp('Skeleton', 'c', { lines: 7 })).success).toBe(false);
    expect(componentSchemas.StatGroup.safeParse(comp('StatGroup', 'c', { tiles: ['a', 'b', 'c', 'd', 'e'] })).success).toBe(false);
    expect(componentSchemas.AgendaView.safeParse(comp('AgendaView', 'c', { days: 8 })).success).toBe(false);
    expect(componentSchemas.ProgressBar.safeParse(comp('ProgressBar', 'c', { value: 101 })).success).toBe(false);
    expect(componentSchemas.Histogram.safeParse(comp('Histogram', 'c', { bins: 4 })).success).toBe(false);
  });
  it('bind must be a pointer; options need a value', () => {
    expect(componentSchemas.TextInput.safeParse(comp('TextInput', 'c', { bind: 'name' })).success).toBe(false);
    expect(componentSchemas.Select.safeParse(comp('Select', 'c', { options: [{ label: 'a' }] })).success).toBe(false);
  });
  it('Dyn rejects objects that are not bindings', () => {
    expect(componentSchemas.Text.safeParse(comp('Text', 'c', { text: { path: '/a', extra: 1 } })).success).toBe(false);
    expect(componentSchemas.Text.safeParse(comp('Text', 'c', { text: { path: '/a' } })).success).toBe(true);
  });
  it('ConfirmAction risk enum', () => {
    expect(componentSchemas.ConfirmAction.safeParse(comp('ConfirmAction', 'c', { risk: 'extreme' })).success).toBe(false);
  });
});

describe('IdentityRequest / CaptchaRequest', () => {
  const idr = (over: Record<string, unknown> = {}) => componentSchemas.IdentityRequest.safeParse(comp('IdentityRequest', 'c', over));
  it('IdentityRequest accepts the sample, rejects bad fields/methods, ignores unknown recommended', () => {
    expect(idr().success).toBe(true);
    expect(idr({ fields: ['ssn'] }).success).toBe(false);
    expect(idr({ fields: [] }).success).toBe(false);
    expect(idr({ fields: ['name', 'name'] }).success).toBe(false);
    expect(idr({ methods: [] }).success).toBe(false);
    expect(idr({ recommended: 'nope' }).success).toBe(true);
  });
  it('CaptchaRequest only takes inline png data URLs', () => {
    const cr = (image: string) => componentSchemas.CaptchaRequest.safeParse(comp('CaptchaRequest', 'c', { image }));
    expect(cr('https://x.com/a.png').success).toBe(false);
    expect(cr('data:image/png;base64,' + 'A'.repeat(300_000)).success).toBe(false);
    expect(cr('data:image/png;base64,AAAA').success).toBe(true);
  });
  it('have no bind prop, are mobile-supported, carriers exported', () => {
    expect(componentSchemas.IdentityRequest.safeParse(comp('IdentityRequest', 'c', { bind: '/x' })).success).toBe(false);
    expect(componentSchemas.CaptchaRequest.safeParse(comp('CaptchaRequest', 'c', { bind: '/x' })).success).toBe(false);
    expect(MOBILE_UNSUPPORTED).not.toContain('IdentityRequest');
    expect(MOBILE_UNSUPPORTED).not.toContain('CaptchaRequest');
    expect(GOV_CARRIERS).toHaveLength(6);
  });
});

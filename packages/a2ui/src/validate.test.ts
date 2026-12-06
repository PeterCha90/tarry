import { describe, expect, it } from 'vitest';
import { TARRY_CATALOG_ID } from './constants.js';
import { SurfaceStore } from './store.js';
import { formatErrorsForLlm, validateMessages } from './validate.js';
import { comp } from './samples.test-util.js';

const create = (surfaceId = 's1') => ({ version: 'v0.9.1', createSurface: { surfaceId, catalogId: TARRY_CATALOG_ID } });
const update = (components: unknown[], surfaceId = 's1') => ({ version: 'v0.9.1', updateComponents: { surfaceId, components } });
const data = (value: unknown, path?: string, surfaceId = 's1') => ({ version: 'v0.9.1', updateDataModel: { surfaceId, path, value } });

const errs = (msgs: unknown, opts?: Parameters<typeof validateMessages>[1]) => {
  const r = validateMessages(msgs, opts);
  expect(r.ok).toBe(false);
  return r.ok ? [] : r.errors;
};

describe('validateMessages: valid', () => {
  it('accepts the BarChart example from UI-CATALOG', () => {
    const bar = {
      id: 'root',
      component: 'BarChart',
      title: '카테고리별 남은 할 일',
      summary: '업무가 7개로 가장 많고, 개인 3개, 공부 2개가 남았어요.',
      x: 'category',
      series: [{ key: 'count', label: '남은 개수' }],
      data: [
        { category: '업무', count: 7 },
        { category: '개인', count: 3 },
        { category: '공부', count: 2 },
      ],
      unit: '개',
    };
    const r = validateMessages([create(), update([bar])]);
    expect(r.ok).toBe(true);
  });

  it('accepts a composed surface with form, list and bindings', () => {
    const msgs = [
      create(),
      update([
        { id: 'root', component: 'Column', children: ['h', 'form', 'list'] },
        comp('Heading', 'h'),
        comp('Form', 'form', { children: ['name'], submit: 'btn' }),
        comp('TextInput', 'name', { bind: '/form/name' }),
        comp('Button', 'btn'),
        comp('List', 'list', { items: { path: '/items' }, template: 'row' }),
        comp('Text', 'row', { text: { path: 'title' } }),
      ]),
      data({ form: { name: '' }, items: [{ title: 'a' }] }),
    ];
    const r = validateMessages(msgs);
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it('accepts components sent across several updateComponents messages', () => {
    const r = validateMessages([
      create(),
      update([{ id: 'root', component: 'Column', children: ['t'] }]),
      update([comp('Text', 't')]),
    ]);
    expect(r.ok).toBe(true);
  });

  it('bound chart data within the limit is fine', () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({ k: String(i), v: i }));
    const r = validateMessages([create(), update([comp('BarChart', 'root', { data: { path: '/d' } })]), data(rows, '/d')]);
    expect(r.ok).toBe(true);
  });
});

describe('validateMessages: errors precise enough for retry', () => {
  it('non-array / empty / non-object', () => {
    expect(errs('x')[0]?.path).toBe('messages');
    expect(errs([])[0]?.message).toMatch(/at least one/);
    expect(errs([5])[0]).toEqual({ path: 'messages[0]', message: 'must be an object' });
  });

  it('message with no / multiple kinds', () => {
    expect(errs([{ version: 'v0.9.1' }])[0]?.message).toMatch(/exactly one of/);
    expect(errs([{ ...create(), ...update([]) }])[0]?.message).toMatch(/exactly one message type/);
  });

  it('wrong version and catalog id', () => {
    const e = errs([{ version: 'v0.8', createSurface: { surfaceId: 's', catalogId: TARRY_CATALOG_ID } }]);
    expect(e[0]?.path).toBe('messages[0].version');
    const e2 = errs([{ version: 'v0.9.1', createSurface: { surfaceId: 's', catalogId: 'https://other/catalog.json' } }]);
    expect(e2[0]?.path).toBe('messages[0].createSurface.catalogId');
  });

  it('unknown component lists allowed names', () => {
    const e = errs([create(), update([{ id: 'root', component: 'Gauge' }])]);
    expect(e[0]?.path).toBe('messages[1].updateComponents.components[0].component');
    expect(e[0]?.message).toMatch(/unknown component "Gauge"; allowed: .*BarChart/);
  });

  it('missing component name', () => {
    expect(errs([create(), update([{ id: 'root' }])])[0]?.message).toMatch(/is required; one of/);
  });

  it('color props get a dedicated message', () => {
    const e = errs([create(), update([comp('Text', 'root', { color: '#f00' })])]);
    expect(e).toHaveLength(1);
    expect(e[0]?.path).toBe('messages[1].updateComponents.components[0].color');
    expect(e[0]?.message).toMatch(/agents never choose colors/);
  });

  it('unknown non-style prop', () => {
    const e = errs([create(), update([comp('Text', 'root', { foo: 1 })])]);
    expect(e[0]?.message).toMatch(/unknown property `foo`/);
  });

  it('chart without summary/title', () => {
    const c: Record<string, unknown> = comp('BarChart', 'root');
    delete c.summary;
    delete c.title;
    const e = errs([create(), update([c])]);
    expect(e.map((x) => x.path).sort()).toEqual([
      'messages[1].updateComponents.components[0].summary',
      'messages[1].updateComponents.components[0].title',
    ]);
    expect(e.every((x) => /required/.test(x.message))).toBe(true);
  });

  it('over 500 literal rows', () => {
    const rows = Array.from({ length: 501 }, (_, i) => ({ k: String(i), v: i }));
    const e = errs([create(), update([comp('BarChart', 'root', { data: rows })])]);
    expect(e.some((x) => /too many rows: at most 500/.test(x.message))).toBe(true);
  });

  it('over 500 bound rows', () => {
    const rows = Array.from({ length: 501 }, (_, i) => ({ k: String(i), v: i }));
    const e = errs([create(), update([comp('BarChart', 'root', { data: { path: '/d' } })]), data(rows, '/d')]);
    expect(e[0]?.message).toMatch(/bound data at \/d has 501 rows/);
  });

  it('chart column names must exist in the rows', () => {
    const e = errs([create(), update([comp('BarChart', 'root', { x: 'nope', series: [{ key: 'ghost', label: 'g' }] })])]);
    expect(e.map((x) => x.path)).toEqual([
      'messages[1].updateComponents.components[0].x',
      'messages[1].updateComponents.components[0].series[0].key',
    ]);
    expect(e[0]?.message).toMatch(/columns: k, v, w, d/);
  });

  it('invalid enum value lists the options', () => {
    const e = errs([create(), update([comp('Badge', 'root', { tone: 'red' })])]);
    expect(e[0]?.path).toBe('messages[1].updateComponents.components[0].tone');
    expect(e[0]?.message).toMatch(/must be one of: "neutral", "info"/);
  });

  it('missing required prop', () => {
    const c: Record<string, unknown> = comp('Image', 'root');
    delete c.alt;
    expect(errs([create(), update([c])])[0]).toMatchObject({ path: 'messages[1].updateComponents.components[0].alt' });
  });

  it('missing root, dangling refs, cycles', () => {
    expect(errs([create(), update([comp('Text', 't')])])[0]?.message).toMatch(/needs a component with id "root"/);
    expect(errs([create(), update([{ id: 'root', component: 'Column', children: ['ghost'] }])])[0]?.message).toMatch(
      /references missing component "ghost"/,
    );
    const cyc = errs([
      create(),
      update([
        { id: 'root', component: 'Column', children: ['a'] },
        { id: 'a', component: 'Column', children: ['root'] },
      ]),
    ]);
    expect(cyc.some((e) => /cycle: root -> a -> root/.test(e.message))).toBe(true);
  });

  it('StatGroup tiles must be StatTile; Form.submit must be Button', () => {
    const e = errs([
      create(),
      update([
        { id: 'root', component: 'Column', children: ['g', 'f'] },
        comp('StatGroup', 'g', { tiles: ['t'] }),
        comp('Text', 't'),
        comp('Form', 'f', { children: [], submit: 't' }),
      ]),
    ]);
    expect(e.some((x) => /StatGroup.tiles must reference StatTile/.test(x.message))).toBe(true);
    expect(e.some((x) => /Form.submit must reference a Button/.test(x.message))).toBe(true);
  });

  it('surface lifecycle errors', () => {
    expect(errs([update([comp('Text', 'root')])])[0]?.message).toMatch(/unknown surface "s1"; send createSurface first/);
    expect(errs([create(), create()])[0]?.message).toMatch(/already exists/);
    expect(errs([{ version: 'v0.9.1', deleteSurface: { surfaceId: 'x' } }])[0]?.message).toMatch(/unknown surface/);
    expect(errs([create(), { version: 'v0.9.1', deleteSurface: { surfaceId: 's1' } }, data(1, '/a')])[0]?.message).toMatch(/unknown surface/);
  });

  it('duplicate ids inside one updateComponents', () => {
    const e = errs([create(), update([comp('Text', 'root'), comp('Text', 'root')])]);
    expect(e.some((x) => /duplicate component id "root"/.test(x.message))).toBe(true);
  });

  it('actions need their required context', () => {
    const bad = { event: { name: 'todo.toggle' } };
    const e = errs([create(), update([comp('Button', 'root', { action: bad })])]);
    expect(e[0]?.message).toMatch(/action `todo.toggle` requires context key `todoId`/);
    expect(validateMessages([create(), update([comp('Button', 'root', { action: { event: { name: 'open.url', context: { url: 'https://x.com' } } } })])]).ok).toBe(true);
  });

  it('unknown action name', () => {
    const e = errs([create(), update([comp('Button', 'root', { action: { event: { name: 'rm.rf' } } })])]);
    expect(e[0]?.path).toMatch(/action\.event\.name$/);
  });

  it('reports errors from several messages at once', () => {
    const e = errs([create(), update([{ id: 'root', component: 'Nope' }]), data(1, undefined, 'zzz')]);
    expect(e.length).toBeGreaterThanOrEqual(2);
  });

  it('formatErrorsForLlm numbers lines', () => {
    expect(formatErrorsForLlm([{ path: 'a', message: 'b' }, { path: 'c', message: 'd' }])).toBe('1. a: b\n2. c: d');
  });
});

describe('validateMessages with existing surfaces', () => {
  it('allows updates to a surface already in the store', () => {
    const store = new SurfaceStore();
    expect(store.process([create(), update([comp('Text', 'root')])]).ok).toBe(true);
    const r = validateMessages([update([comp('Text', 'root', { text: 'new' })])], { existing: store });
    expect(r.ok).toBe(true);
  });
  it('rejects createSurface for an existing surface', () => {
    const store = new SurfaceStore();
    store.process([create(), update([comp('Text', 'root')])]);
    expect(errs([create()], { existing: store })[0]?.message).toMatch(/already exists/);
  });
  it('dangling refs are checked against existing components too', () => {
    const store = new SurfaceStore();
    store.process([create(), update([comp('Text', 'leaf'), { id: 'root', component: 'Column', children: ['leaf'] }])]);
    const r = validateMessages([update([{ id: 'root', component: 'Column', children: ['leaf', 'new'] }])], { existing: store });
    expect(r.ok).toBe(false);
  });
});

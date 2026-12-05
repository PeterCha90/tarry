import { describe, expect, it, vi } from 'vitest';
import { TARRY_CATALOG_ID } from './constants.js';
import { SurfaceStore, storeFromOperations } from './store.js';
import type { A2uiMessage } from './messages.js';
import { resolveDyn, resolvePointer, setPointer } from './pointer.js';
import { comp } from './samples.test-util.js';

const create = (surfaceId = 's1'): A2uiMessage => ({
  version: 'v0.9.1',
  createSurface: { surfaceId, catalogId: TARRY_CATALOG_ID },
});

describe('pointer helpers', () => {
  const model = { a: { b: [{ c: 1 }, { c: 2 }] }, 'x/y': 5, 'm~n': 6, list: [{ title: 'T' }] };
  it('resolves absolute pointers, arrays and escapes', () => {
    expect(resolvePointer(model, '/a/b/1/c')).toBe(2);
    expect(resolvePointer(model, '/x~1y')).toBe(5);
    expect(resolvePointer(model, '/m~0n')).toBe(6);
    expect(resolvePointer(model, '/')).toBe(model);
    expect(resolvePointer(model, '/a/zzz/c')).toBeUndefined();
    expect(resolvePointer(model, '/a/b/9')).toBeUndefined();
    expect(resolvePointer(model, '/a/b/length')).toBeUndefined();
    expect(resolvePointer(model, '/toString')).toBeUndefined();
  });
  it('relative paths read from the scope', () => {
    expect(resolvePointer(model, 'title', model.list[0])).toBe('T');
    expect(resolvePointer(model, './title', model.list[0])).toBe('T');
    expect(resolvePointer(model, 'title')).toBeUndefined();
  });
  it('resolveDyn handles literal and binding', () => {
    expect(resolveDyn('hi', model)).toBe('hi');
    expect(resolveDyn({ path: '/a/b/0/c' }, model)).toBe(1);
    expect(resolveDyn(0, model)).toBe(0);
  });
  it('setPointer is immutable and shares untouched branches', () => {
    const next = setPointer(model, '/a/b/0/c', 9) as typeof model;
    expect(next.a.b[0]?.c).toBe(9);
    expect(model.a.b[0]?.c).toBe(1);
    expect(next.list).toBe(model.list);
    expect(next.a.b[1]).toBe(model.a.b[1]);
  });
  it('setPointer creates intermediates, replaces root, removes on undefined', () => {
    expect(setPointer(undefined, '/a/b', 1)).toEqual({ a: { b: 1 } });
    expect(setPointer({ a: 1 }, '/', { z: 1 })).toEqual({ z: 1 });
    expect(setPointer({ a: 1, b: 2 }, '/a', undefined)).toEqual({ b: 2 });
    expect(setPointer({ l: [1, 2, 3] }, '/l/1', undefined)).toEqual({ l: [1, 3] });
    expect(setPointer({ l: 5 }, '/l/x', 1)).toEqual({ l: { x: 1 } });
  });
});

describe('SurfaceStore', () => {
  it('builds surface state from messages', () => {
    const store = new SurfaceStore();
    const r = store.process([
      create(),
      { version: 'v0.9.1', updateComponents: { surfaceId: 's1', components: [comp('Text', 'root', { text: { path: '/msg' } })] } },
      { version: 'v0.9.1', updateDataModel: { surfaceId: 's1', path: '/msg', value: '안녕' } },
    ]);
    expect(r.ok).toBe(true);
    const s = store.getSurface('s1')!;
    expect(s.root).toBe('root');
    expect(Object.keys(s.components)).toEqual(['root']);
    expect(resolveDyn((s.components.root as { text: unknown }).text, s.dataModel)).toBe('안녕');
    expect(store.getSnapshot().order).toEqual(['s1']);
  });

  it('merges component updates by id and keeps the others', () => {
    const store = new SurfaceStore();
    store.process([
      create(),
      { version: 'v0.9.1', updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Column', children: ['t'] }, comp('Text', 't', { text: 'a' })] } },
    ]);
    const before = store.getSurface('s1')!;
    store.process([{ version: 'v0.9.1', updateComponents: { surfaceId: 's1', components: [comp('Text', 't', { text: 'b' })] } }]);
    const after = store.getSurface('s1')!;
    expect((after.components.t as { text: string }).text).toBe('b');
    expect(after.components.root).toBe(before.components.root);
    expect(after).not.toBe(before);
  });

  it('snapshots are immutable and structurally shared', () => {
    const store = new SurfaceStore();
    store.process([create('a'), create('b')]);
    const s1 = store.getSnapshot();
    store.process([{ version: 'v0.9.1', updateDataModel: { surfaceId: 'a', path: '/x', value: 1 } }]);
    const s2 = store.getSnapshot();
    expect(s2).not.toBe(s1);
    expect(s2.surfaces.b).toBe(s1.surfaces.b);
    expect(s2.surfaces.a).not.toBe(s1.surfaces.a);
    expect(s1.surfaces.a?.dataModel).toBeUndefined();
    expect(Object.isFrozen(s2)).toBe(true);
    expect(() => {
      (s2.surfaces as Record<string, unknown>).zzz = 1;
    }).toThrow();
  });

  it('subscribe/getSnapshot work like useSyncExternalStore', () => {
    const store = new SurfaceStore();
    const fn = vi.fn();
    const unsub = store.subscribe(fn);
    const snap0 = store.getSnapshot();
    expect(store.getSnapshot()).toBe(snap0); // stable when nothing changed
    store.process([create()]);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).not.toBe(snap0);
    unsub();
    store.process([{ version: 'v0.9.1', updateDataModel: { surfaceId: 's1', path: '/a', value: 1 } }]);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not notify when nothing changed (all errors) and rejects invalid input atomically', () => {
    const store = new SurfaceStore();
    store.process([create()]);
    const fn = vi.fn();
    store.subscribe(fn);
    const snap = store.getSnapshot();
    const r = store.process([{ version: 'v0.9.1', updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Nope' }] } }]);
    expect(r.ok).toBe(false);
    expect(fn).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toBe(snap);
  });

  it('deleteSurface removes it and its order entry', () => {
    const store = new SurfaceStore();
    store.process([create('a'), create('b')]);
    store.process([{ version: 'v0.9.1', deleteSurface: { surfaceId: 'a' } }]);
    expect(store.has('a')).toBe(false);
    expect(store.getSnapshot().order).toEqual(['b']);
  });

  it('apply() reports protocol errors but still applies the rest', () => {
    const store = new SurfaceStore();
    const r = store.apply([
      { version: 'v0.9.1', updateDataModel: { surfaceId: 'nope', value: 1 } },
      create(),
    ]);
    expect(r.ok).toBe(false);
    expect(store.has('s1')).toBe(true);
  });

  it('setData writes user input into the data model', () => {
    const store = new SurfaceStore();
    store.process([create()]);
    expect(store.setData('s1', '/form/name', '타리')).toBe(true);
    expect(resolvePointer(store.getSurface('s1')!.dataModel, '/form/name')).toBe('타리');
    expect(store.setData('missing', '/a', 1)).toBe(false);
  });

  it('removing a data key through updateDataModel without value', () => {
    const store = new SurfaceStore();
    store.process([create(), { version: 'v0.9.1', updateDataModel: { surfaceId: 's1', value: { a: 1, b: 2 } } }]);
    store.process([{ version: 'v0.9.1', updateDataModel: { surfaceId: 's1', path: '/a' } }]);
    expect(store.getSurface('s1')!.dataModel).toEqual({ b: 2 });
  });

  it('reset clears everything', () => {
    const store = new SurfaceStore();
    store.process([create()]);
    store.reset();
    expect(store.getSnapshot().order).toEqual([]);
  });

  it('storeFromOperations rebuilds a persisted surface (GUI-12)', () => {
    const ops = [
      create(),
      { version: 'v0.9.1', updateComponents: { surfaceId: 's1', components: [comp('Text', 'root')] } },
    ];
    const { store, result } = storeFromOperations(JSON.parse(JSON.stringify(ops)));
    expect(result.ok).toBe(true);
    expect(store.getSurface('s1')?.root).toBe('root');
  });
});

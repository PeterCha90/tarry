import { COMPONENT_NAMES, SurfaceStore, TARRY_CATALOG_ID } from '@tarry/a2ui';
import { describe, expect, it } from 'vitest';
import { componentSamples, groups } from '../playground/surfaces.js';
import { createPlaygroundData } from '../playground/provider.js';
import { renderSurface } from './test/helpers.js';

describe('playground samples', () => {
  it('cover every catalog component exactly once in the groups', () => {
    const listed = groups.flatMap((g) => g.names);
    expect([...listed].sort()).toEqual([...COMPONENT_NAMES].sort());
    expect(new Set(listed).size).toBe(listed.length);
  });

  it.each(COMPONENT_NAMES)('%s sample is valid catalog JSON and renders', (name) => {
    const sample = componentSamples[name];
    const store = new SurfaceStore();
    const result = store.process([
      { version: 'v0.9.1', createSurface: { surfaceId: 's1', catalogId: TARRY_CATALOG_ID } },
      { version: 'v0.9.1', updateComponents: { surfaceId: 's1', components: sample.components } },
      ...(sample.data !== undefined ? [{ version: 'v0.9.1', updateDataModel: { surfaceId: 's1', path: '/', value: sample.data } }] : []),
    ]);
    expect(result).toEqual({ ok: true });
    const { container } = renderSurface(store, { provider: createPlaygroundData().provider });
    expect(container.querySelector('[data-a2-fallback]')).toBeNull();
  });

  it('the playground data layer applies local actions', () => {
    const data = createPlaygroundData();
    expect(data.provider.getTodo('todo-1')?.done).toBe(false);
    data.applyLocal('todo.toggle', { todoId: 'todo-1' });
    expect(data.provider.getTodo('todo-1')?.done).toBe(true);
    data.applyLocal('bookmark.markRead', { bookmarkId: 'bm-1' });
    expect(data.provider.getBookmark('bm-1')?.is_read).toBe(true);
  });
});

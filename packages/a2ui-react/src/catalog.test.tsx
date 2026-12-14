import { COMPONENT_NAMES, type ComponentName } from '@tarry/a2ui';
import { describe, expect, it } from 'vitest';
import { renderers } from './registry.js';
import { helpers, samples } from './test/samples.js';
import { makeStore, renderSurface, type Comp } from './test/helpers.js';

describe('catalog coverage', () => {
  it('has a renderer for every catalog component', () => {
    expect(Object.keys(renderers).sort()).toEqual([...COMPONENT_NAMES].sort());
    expect(COMPONENT_NAMES.length).toBe(95);
  });

  it('has a sample for every catalog component', () => {
    expect(Object.keys(samples).sort()).toEqual([...COMPONENT_NAMES].sort());
  });

  describe.each(COMPONENT_NAMES)('%s', (name: ComponentName) => {
    it('renders its catalog sample without errors', () => {
      const root = { id: 'root', component: name, ...samples[name] } as Comp;
      const components = [...helpers.filter((h) => h.id !== 'root'), root] as Comp[];
      const store = makeStore(components, { items: ['하나', '둘'], f: {} });
      const { container } = renderSurface(store);
      expect(container.querySelector('[data-a2-fallback="error"]')).toBeNull();
      expect(container.querySelector('[data-a2-fallback="unknown"]')).toBeNull();
      expect(container.querySelector('.a2ui-root')?.children.length ?? 0).toBeGreaterThan(0);
    });
  });
});

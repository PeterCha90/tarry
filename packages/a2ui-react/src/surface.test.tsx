import { act, render, screen } from '@testing-library/react';
import { SurfaceStore, TARRY_CATALOG_ID } from '@tarry/a2ui';
import { describe, expect, it, vi } from 'vitest';
import { A2uiSurface } from './A2uiSurface.js';
import { makeRawStore, makeStore, renderComponent, renderSurface, SID, text } from './test/helpers.js';

describe('A2uiSurface', () => {
  it('renders nothing until the surface has a root component', () => {
    const store = new SurfaceStore();
    const { container } = render(<A2uiSurface store={store} surfaceId={SID} />);
    expect(container).toBeEmptyDOMElement();
    act(() => {
      store.process([{ version: 'v0.9.1', createSurface: { surfaceId: SID, catalogId: TARRY_CATALOG_ID } }]);
    });
    expect(container).toBeEmptyDOMElement();
    act(() => {
      store.process([{ version: 'v0.9.1', updateComponents: { surfaceId: SID, components: [text('root', '안녕')] } }]);
    });
    expect(screen.getByText('안녕')).toBeInTheDocument();
  });

  it('follows data model bindings live', () => {
    const store = makeStore([{ id: 'root', component: 'Text', text: { path: '/msg' } }], { msg: '처음' });
    renderSurface(store);
    expect(screen.getByText('처음')).toBeInTheDocument();
    act(() => {
      store.process([{ version: 'v0.9.1', updateDataModel: { surfaceId: SID, path: '/msg', value: '바뀜' } }]);
    });
    expect(screen.getByText('바뀜')).toBeInTheDocument();
    expect(screen.queryByText('처음')).toBeNull();
  });

  it('applies component updates and removals live', () => {
    const store = makeStore([
      { id: 'root', component: 'Column', children: ['a'] },
      text('a', '가'),
    ]);
    renderSurface(store);
    act(() => {
      store.process([
        {
          version: 'v0.9.1',
          updateComponents: {
            surfaceId: SID,
            components: [{ id: 'root', component: 'Column', children: ['a', 'b'] }, text('b', '나'), text('a', '가2')],
          },
        },
      ]);
    });
    expect(screen.getByText('가2')).toBeInTheDocument();
    expect(screen.getByText('나')).toBeInTheDocument();
    act(() => {
      store.process([{ version: 'v0.9.1', deleteSurface: { surfaceId: SID } }]);
    });
    expect(screen.queryByText('가2')).toBeNull();
  });

  it('renders List items with the item as scope for relative bindings', () => {
    const store = makeStore(
      [
        { id: 'root', component: 'List', items: { path: '/people' }, template: 'row' },
        { id: 'row', component: 'Text', text: { path: 'name' } },
      ],
      { people: [{ name: '철수' }, { name: '영희' }] },
    );
    renderSurface(store);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['철수', '영희']);
    act(() => {
      store.process([{ version: 'v0.9.1', updateDataModel: { surfaceId: SID, path: '/people/1/name', value: '민수' } }]);
    });
    expect(screen.getByText('민수')).toBeInTheDocument();
  });

  describe('unknown and broken components never render', () => {
    it('shows a small fallback for an unknown component name', () => {
      const store = makeRawStore([{ id: 'root', component: 'Nope', secret: 'x' }]);
      const { container } = renderSurface(store);
      const note = screen.getByRole('note');
      expect(note).toHaveAttribute('data-a2-fallback', 'unknown');
      expect(container.textContent).not.toContain('x');
    });

    it('does not resolve Object.prototype names as components', () => {
      const store = makeRawStore([{ id: 'root', component: 'constructor' }]);
      renderSurface(store);
      expect(screen.getByRole('note')).toHaveAttribute('data-a2-fallback', 'unknown');
    });

    it('shows a fallback for a missing child id', () => {
      const store = makeRawStore([{ id: 'root', component: 'Column', children: ['ghost'] }]);
      renderSurface(store);
      expect(screen.getByRole('note')).toHaveAttribute('data-a2-fallback', 'missing');
    });

    it('survives a component whose props are malformed (error boundary) and keeps siblings', () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const store = makeRawStore([
        { id: 'root', component: 'Column', children: ['bad', 'ok'] },
        { id: 'bad', component: 'Tabs' }, // no `tabs` array
        text('ok', '멀쩡'),
      ]);
      renderSurface(store);
      expect(screen.getByRole('note')).toHaveAttribute('data-a2-fallback', 'error');
      expect(screen.getByText('멀쩡')).toBeInTheDocument();
      spy.mockRestore();
    });

    it('stops at a maximum depth instead of recursing forever on cyclic refs', () => {
      const store = makeRawStore([
        { id: 'root', component: 'Column', children: ['b'] },
        { id: 'b', component: 'Column', children: ['root'] },
      ]);
      renderSurface(store);
      expect(document.querySelector('[data-a2-fallback="depth"]')).not.toBeNull();
    });
  });

  it('never interprets agent text as HTML', () => {
    const payload = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';
    const { container } = renderComponent({ component: 'Text', text: payload });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<img');
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('sets light and dark theme variables on the root', () => {
    const store = makeStore([text('root', 'x')]);
    const { container, rerender } = render(<A2uiSurface store={store} surfaceId={SID} theme="dark" />);
    const root = container.querySelector<HTMLElement>('.a2ui-root')!;
    expect(root.dataset.theme).toBe('dark');
    const dark = root.style.getPropertyValue('--a2-bg');
    rerender(<A2uiSurface store={store} surfaceId={SID} theme="light" />);
    expect(root.dataset.theme).toBe('light');
    expect(root.style.getPropertyValue('--a2-bg')).not.toBe(dark);
  });
});

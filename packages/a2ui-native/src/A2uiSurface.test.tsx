import { act, render, screen, userEvent } from '@testing-library/react-native';
import { memo } from 'react';
import { Text } from 'react-native';
import { SurfaceStore, TARRY_CATALOG_ID, type TarryComponent } from '@tarry/a2ui';
import { darkColors, lightColors } from '@tarry/shared/tokens';
import { A2uiSurface } from './A2uiSurface.js';
import { registry } from './registry.js';
import { SURFACE, button, makeStore, renderSurface, text } from './test-utils/harness.js';

const V = 'v0.9.1' as const;
const create = (id = SURFACE) => ({ version: V, createSurface: { surfaceId: id, catalogId: TARRY_CATALOG_ID } });
const update = (components: unknown[], id = SURFACE) => ({ version: V, updateComponents: { surfaceId: id, components } });

const flatten = (style: unknown): Record<string, unknown> =>
  Object.assign({}, ...(Array.isArray(style) ? style.flat(Infinity) : [style]).filter(Boolean));

describe('A2uiSurface', () => {
  it('renders nothing for an unknown surface, or the fallback text when given', async () => {
    const store = new SurfaceStore();
    await render(<A2uiSurface store={store} surfaceId="nope" />);
    expect(screen.toJSON()).toBeNull();
    await render(<A2uiSurface store={store} surfaceId="nope" fallbackText="화면을 불러오지 못했어요" />);
    expect(screen.getByText('화면을 불러오지 못했어요')).toBeOnTheScreen();
  });

  it('shows a skeleton until the root component arrives, then streams updates in', async () => {
    const store = new SurfaceStore();
    store.process([create()]);
    await render(<A2uiSurface store={store} surfaceId={SURFACE} />);
    expect(screen.getByLabelText('불러오는 중')).toBeOnTheScreen();

    await act(async () => {
      store.process([update([{ id: 'root', component: 'Column', children: ['a'] }, text('a', '먼저')])]);
    });
    expect(screen.getByText('먼저')).toBeOnTheScreen();
    await act(async () => {
      store.process([update([{ id: 'root', component: 'Column', children: ['a', 'b'] }, text('b', '나중')])]);
    });
    expect(screen.getByText('나중')).toBeOnTheScreen();
  });

  it('updates bound text when the data model changes (updateDataModel)', async () => {
    const store = makeStore([{ id: 'root', component: 'Text', text: { path: '/msg' } }], { msg: '안녕' });
    await render(<A2uiSurface store={store} surfaceId={SURFACE} />);
    expect(screen.getByText('안녕')).toBeOnTheScreen();
    await act(async () => {
      store.process([{ version: V, updateDataModel: { surfaceId: SURFACE, path: '/msg', value: '잘 가' } }]);
    });
    expect(screen.getByText('잘 가')).toBeOnTheScreen();
  });

  it('replaces a component definition in place (updateComponents)', async () => {
    const store = makeStore([text('root', '버전 1')]);
    await render(<A2uiSurface store={store} surfaceId={SURFACE} />);
    await act(async () => {
      store.process([update([text('root', '버전 2')])]);
    });
    expect(screen.getByText('버전 2')).toBeOnTheScreen();
  });

  it('unmounts content when the surface is deleted', async () => {
    const store = makeStore([text('root', '곧 사라져요')]);
    await render(<A2uiSurface store={store} surfaceId={SURFACE} />);
    await act(async () => {
      store.process([{ version: V, deleteSurface: { surfaceId: SURFACE } }]);
    });
    expect(screen.queryByText('곧 사라져요')).toBeNull();
  });

  it('keeps several surfaces of one store independent', async () => {
    const store = new SurfaceStore();
    store.process([create('a'), update([text('root', '화면 A')], 'a'), create('b'), update([text('root', '화면 B')], 'b')]);
    await render(
      <>
        <A2uiSurface store={store} surfaceId="a" />
        <A2uiSurface store={store} surfaceId="b" />
      </>,
    );
    expect(screen.getByText('화면 A')).toBeOnTheScreen();
    expect(screen.getByText('화면 B')).toBeOnTheScreen();
    await act(async () => {
      store.process([update([text('root', '화면 A2')], 'a')]);
    });
    expect(screen.getByText('화면 A2')).toBeOnTheScreen();
    expect(screen.getByText('화면 B')).toBeOnTheScreen();
  });

  it('actions carry the surface id of their own surface', async () => {
    const store = new SurfaceStore();
    store.process([create('a'), update([button('root', 'A 버튼')], 'a'), create('b'), update([button('root', 'B 버튼')], 'b')]);
    const onAction = jest.fn();
    await render(
      <>
        <A2uiSurface store={store} surfaceId="a" onAction={onAction} />
        <A2uiSurface store={store} surfaceId="b" onAction={onAction} />
      </>,
    );
    await userEvent.press(screen.getByRole('button', { name: 'B 버튼' }));
    expect(onAction.mock.calls[0][1]).toMatchObject({ surfaceId: 'b' });
  });

  it('uses the latest onAction without re-creating the tree', async () => {
    const store = makeStore([button('root', '누르기')]);
    const first = jest.fn();
    const second = jest.fn();
    const r = await render(<A2uiSurface store={store} surfaceId={SURFACE} onAction={first} />);
    await r.rerender(<A2uiSurface store={store} surfaceId={SURFACE} onAction={second} />);
    await userEvent.press(screen.getByRole('button', { name: '누르기' }));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('works without any onAction handler', async () => {
    await renderSurface([button('root', '그냥')]);
    await userEvent.press(screen.getByRole('button', { name: '그냥' }));
    expect(screen.getByRole('button', { name: '그냥' })).toBeOnTheScreen();
  });
});

describe('fallbacks and robustness', () => {
  const unvalidated = (components: unknown[]): SurfaceStore => {
    const store = new SurfaceStore();
    // apply() skips validation on purpose: a stored surface from a newer catalog must not crash this app
    store.apply([create() as never, update(components) as never]);
    return store;
  };

  it('unknown components degrade to a line of text', async () => {
    const store = unvalidated([{ id: 'root', component: 'Column', children: ['x', 'ok'] }, { id: 'x', component: 'HologramProjector' }, text('ok', '정상')]);
    await render(<A2uiSurface store={store} surfaceId={SURFACE} />);
    expect(screen.getByText('지원하지 않는 구성요소예요 (HologramProjector)')).toBeOnTheScreen();
    expect(screen.getByText('정상')).toBeOnTheScreen();
  });

  it('a component that throws is contained to its own slot', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const original = registry.Divider;
    registry.Divider = (() => {
      throw new Error('boom');
    }) as never;
    try {
      await renderSurface([{ id: 'root', component: 'Column', children: ['d', 'a'] }, { id: 'd', component: 'Divider' }, text('a', '옆 컴포넌트')]);
      expect(screen.getByText('Divider을(를) 표시할 수 없어요')).toBeOnTheScreen();
      expect(screen.getByText('옆 컴포넌트')).toBeOnTheScreen();
    } finally {
      registry.Divider = original;
      err.mockRestore();
      warn.mockRestore();
    }
  });

  it('reference cycles stop at a depth limit instead of hanging', async () => {
    const store = unvalidated([
      { id: 'root', component: 'Column', children: ['b'] },
      { id: 'b', component: 'Column', children: ['root'] },
    ]);
    await render(<A2uiSurface store={store} surfaceId={SURFACE} />);
    expect(screen.getByText('화면이 너무 깊게 중첩되어 있어요')).toBeOnTheScreen();
  });

  it('a surface-level crash shows the fallback text', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const store = makeStore([text('root', 'x')]);
    const original = registry.Text;
    // crash outside any node boundary: break the registry lookup itself
    Object.defineProperty(registry, 'Text', {
      configurable: true,
      get() {
        throw new Error('registry down');
      },
    });
    try {
      await render(<A2uiSurface store={store} surfaceId={SURFACE} fallbackText="화면을 그릴 수 없어요" />);
      expect(screen.getByText('화면을 그릴 수 없어요')).toBeOnTheScreen();
    } finally {
      Object.defineProperty(registry, 'Text', { configurable: true, writable: true, value: original });
      err.mockRestore();
      warn.mockRestore();
    }
  });
});

describe('theme', () => {
  const colorOf = () => flatten(screen.getByText('색').props.style).color;
  it('follows the colorScheme prop with shared design tokens', async () => {
    await renderSurface([text('root', '색')], { colorScheme: 'light' });
    expect(colorOf()).toBe(lightColors.text);
    await renderSurface([text('root', '색')], { colorScheme: 'dark' });
    expect(colorOf()).toBe(darkColors.text);
  });

  it('tones come from tokens, not from the agent', async () => {
    await renderSurface([{ id: 'root', component: 'Text', text: '색', tone: 'danger' }], { colorScheme: 'dark' });
    expect(colorOf()).toBe(require('@tarry/shared/tokens').darkTones.danger.fg);
  });
});

describe('performance: memoized nodes', () => {
  let renders: string[] = [];
  const original = registry.Text;
  beforeEach(() => {
    renders = [];
    const Spy = memo(function Spy({ c }: { c: Extract<TarryComponent, { component: 'Text' }> }) {
      renders.push(c.id);
      return <Text>{typeof c.text === 'string' ? c.text : 'bound'}</Text>;
    });
    registry.Text = Spy as never;
  });
  afterEach(() => {
    registry.Text = original;
  });

  it('a data model change does not re-render components that do not read it', async () => {
    const store = makeStore(
      [
        { id: 'root', component: 'Column', children: ['t1', 't2', 'in'] },
        text('t1', '고정 1'),
        text('t2', '고정 2'),
        { id: 'in', component: 'TextInput', label: '입력', bind: '/x' },
      ],
      { x: '' },
    );
    await render(<A2uiSurface store={store} surfaceId={SURFACE} />);
    const before = renders.length;
    expect(before).toBe(2);
    await act(async () => {
      store.setData(SURFACE, '/x', 'a');
      store.setData(SURFACE, '/x', 'ab');
    });
    expect(renders.length).toBe(before); // memo(Spy) props unchanged; Column / RenderNode did not re-render either
  });

  it('only the changed component re-renders when one definition is updated', async () => {
    const store = makeStore([{ id: 'root', component: 'Column', children: ['t1', 't2'] }, text('t1', '하나'), text('t2', '둘')]);
    await render(<A2uiSurface store={store} surfaceId={SURFACE} />);
    renders = [];
    await act(async () => {
      store.process([update([text('t2', '둘 바뀜')])]);
    });
    expect(renders).toEqual(['t2']);
  });
});

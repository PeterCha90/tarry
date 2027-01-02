/** The dog's page when something goes wrong: it never leaves a square that takes clicks, and Tarry is told. */
import { act, cleanup, render } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RETRIES, RETRY_MS } from './clickThrough';
import { PetWindow } from './PetWindow';

const fake = vi.hoisted(() => ({
  said: [] as unknown[][],
  sent: [] as boolean[],
  areaAsked: 0,
  areaFails: 0,
  breaks: null as null | 'load' | 'webgl' | 'render',
  dogs: 0,
  rejects: 0,
  fail: null as null | ((e: unknown) => void),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async () => {
    if (fake.areaAsked++ < fake.areaFails) throw new Error('no monitor');
    return { x: 0, y: 0, width: 800, height: 600, perches: false };
  },
}));
vi.mock('@tauri-apps/api/event', () => ({
  emitTo: async (...args: unknown[]) => void fake.said.push(args),
  listen: async () => () => {},
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setIgnoreCursorEvents: async (on: boolean) => {
      fake.sent.push(on);
      if (fake.rejects-- > 0) throw new Error('refused');
    },
  }),
}));
vi.mock('./PetDog', () => ({
  PetDog: ({ onFail, clickThrough }: { onFail: (e: unknown) => void; clickThrough: { set(on: boolean): void } }) => {
    fake.dogs++;
    fake.fail = onFail;
    if (fake.breaks === 'render') throw new Error('render');
    useEffect(() => {
      // The dog was taking clicks when it went wrong.
      clickThrough.set(false);
      if (fake.breaks === 'webgl') throw new Error('no WebGL');
      if (fake.breaks === 'load') onFail(new Error('no model'));
    }, [onFail, clickThrough]);
    return <canvas />;
  },
}));

beforeEach(() => {
  Object.assign(fake, { said: [], sent: [], areaAsked: 0, areaFails: 0, breaks: null, dogs: 0, rejects: 0, fail: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const failures = () => fake.said.filter((args) => args[2] === 'failed');

describe('the dog’s page', () => {
  it('lets clicks through from the start, before there is anything to show', async () => {
    fake.areaFails = Infinity;
    const view = render(<PetWindow />);
    await act(async () => {});
    expect(fake.sent).toEqual([true]);
    expect(view.container.querySelector('canvas')).toBeNull();
    expect(failures()).toEqual([]);
  });

  it.each(['load', 'webgl', 'render'] as const)('says it failed and lets clicks through (%s)', async (breaks) => {
    fake.breaks = breaks;
    const view = render(<PetWindow />);
    await act(async () => {});
    await act(async () => {});
    expect(failures()).toEqual([['main', 'pet-did', 'failed']]);
    expect(fake.sent.at(-1)).toBe(true);
    expect(view.container.querySelector('canvas')).toBeNull();
  });

  it('asks for the work area again soon, and then less often', async () => {
    vi.useFakeTimers();
    fake.areaFails = 5;
    render(<PetWindow />);
    const askedAfter = async (ms: number) => {
      await act(() => vi.advanceTimersByTimeAsync(ms));
      return fake.areaAsked;
    };
    expect(await askedAfter(0)).toBe(1);
    expect(await askedAfter(1000)).toBe(2);
    expect(await askedAfter(2000)).toBe(3);
    expect(await askedAfter(5000)).toBe(4);
    expect(fake.dogs).toBe(0);
    expect(fake.sent).toEqual([true]);
    // Then as usual: every 30 s from the start.
    expect(await askedAfter(22_000)).toBe(5);
    expect(await askedAfter(30_000)).toBe(6);
    expect(fake.dogs).toBeGreaterThan(0);
  });

  it('says it failed when the window goes on refusing to let clicks through', async () => {
    vi.useFakeTimers();
    fake.rejects = RETRIES + 1;
    render(<PetWindow />);
    await act(() => vi.advanceTimersByTimeAsync(RETRY_MS * 10));
    expect(failures()).toEqual([['main', 'pet-did', 'failed']]);
    expect(fake.sent.at(-1)).toBe(true);
  });

  it('says it only once, whatever fails after the first', async () => {
    const view = render(<PetWindow />);
    await act(async () => {});
    const fail = fake.fail!;
    await act(async () => fail(new Error('context')));
    await act(async () => fail(new Error('pointer')));
    expect(failures()).toHaveLength(1);
    expect(view.container.querySelector('canvas')).toBeNull();
  });
});

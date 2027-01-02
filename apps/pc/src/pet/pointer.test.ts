import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOST_AFTER, watchPointer } from './pointer';

const fake = vi.hoisted(() => ({
  scale: async () => 2,
  position: async () => ({ x: 200, y: 100 }),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ scaleFactor: () => fake.scale() }),
  cursorPosition: () => fake.position(),
}));

beforeEach(() => {
  vi.useFakeTimers();
  fake.scale = async () => 2;
  fake.position = async () => ({ x: 200, y: 100 });
  vi.stubGlobal('devicePixelRatio', 1.25);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('where the pointer is', () => {
  it('is asked for in the points of the screen', async () => {
    const watch = watchPointer();
    await vi.advanceTimersByTimeAsync(0);
    expect(watch.read()).toEqual({ x: 100, y: 50 });
    watch.stop();
  });

  it('goes on with the page’s own scale where the window’s cannot be read', async () => {
    fake.scale = async () => {
      throw new Error('not allowed');
    };
    const watch = watchPointer();
    await vi.advanceTimersByTimeAsync(0);
    expect(watch.read()).toEqual({ x: 160, y: 80 });
    fake.position = async () => ({ x: 500, y: 250 });
    await vi.advanceTimersByTimeAsync(100);
    expect(watch.read()).toEqual({ x: 400, y: 200 });
    watch.stop();
  });

  it('is unknown for a poll that fails, which is tried again, and said once', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const watch = watchPointer();
    await vi.advanceTimersByTimeAsync(0);
    const good = fake.position;
    fake.position = async () => {
      throw new Error('no cursor');
    };
    await vi.advanceTimersByTimeAsync(100);
    expect(watch.read()).toBeNull();
    fake.position = good;
    await vi.advanceTimersByTimeAsync(100);
    expect(watch.read()).toEqual({ x: 100, y: 50 });
    expect(log).toHaveBeenCalledTimes(1);
    watch.stop();
  });

  /** A cursor that answers only while `works`, and the passing of `n` questions. */
  const cursor = () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const state = { works: false, asked: 0 };
    fake.position = async () => {
      state.asked++;
      if (!state.works) throw new Error('no cursor');
      return { x: 200, y: 100 };
    };
    const ask = async (n: number) => {
      const until = state.asked + n;
      while (state.asked < until) await vi.advanceTimersToNextTimerAsync();
    };
    return { state, ask };
  };

  it('fails, once, when it could never be asked', async () => {
    const { ask } = cursor();
    const failed = vi.fn();
    const watch = watchPointer(failed);
    await ask(LOST_AFTER - 1);
    expect(failed).not.toHaveBeenCalled();
    await ask(1);
    expect(failed).toHaveBeenCalledTimes(1);
    await ask(LOST_AFTER);
    expect(failed).toHaveBeenCalledTimes(1);
    watch.stop();
  });

  it('never fails once it has answered, and goes on asking until it answers again', async () => {
    const { state, ask } = cursor();
    state.works = true;
    const failed = vi.fn();
    const watch = watchPointer(failed);
    await ask(1);
    // A locked screen, a permission prompt, sleep.
    state.works = false;
    await ask(LOST_AFTER * 2);
    expect(watch.read()).toBeNull();
    expect(failed).not.toHaveBeenCalled();
    state.works = true;
    await ask(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(watch.read()).toEqual({ x: 100, y: 50 });
    watch.stop();
  });
});

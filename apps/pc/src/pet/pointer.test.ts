import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchPointer } from './pointer';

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
});

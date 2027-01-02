import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchArea } from './watchArea';
import type { PetArea } from './workArea';

const area: PetArea = { x: 0, y: 25, width: 1440, height: 875, perches: true };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('watching the work area', () => {
  it('tells of it at once, and again only when it differs, until it is stopped', async () => {
    let now = area;
    const ask = vi.fn(async () => ({ ...now }));
    const told: PetArea[] = [];
    const stop = watchArea(ask, (a) => told.push(a));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(told).toEqual([area]);
    now = { ...area, height: 800 };
    await vi.advanceTimersByTimeAsync(30_000);
    expect(told).toEqual([area, now]);
    stop();
    now = area;
    await vi.advanceTimersByTimeAsync(90_000);
    expect(told).toHaveLength(2);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it('asks soon after the screen changed', async () => {
    const ask = vi.fn(async () => area);
    const stop = watchArea(ask, () => {});
    await vi.advanceTimersByTimeAsync(0);
    vi.spyOn(window.screen, 'availHeight', 'get').mockReturnValue(500);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ask).toHaveBeenCalledTimes(2);
    stop();
  });

  it('says once that it cannot ask, and goes on asking', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ask = vi.fn(async (): Promise<PetArea> => {
      throw new Error('no monitor');
    });
    const stop = watchArea(ask, () => {}, 10);
    await vi.advanceTimersByTimeAsync(35);
    expect(ask.mock.calls.length).toBeGreaterThan(2);
    expect(log).toHaveBeenCalledTimes(1);
    stop();
  });
});

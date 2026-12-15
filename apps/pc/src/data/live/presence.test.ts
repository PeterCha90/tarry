import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPresenceBeat } from './presence';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createPresenceBeat', () => {
  it('beats right away and then once per interval, and stops when switched off', () => {
    const beat = vi.fn(async () => undefined);
    const p = createPresenceBeat(beat, 30_000);
    expect(beat).not.toHaveBeenCalled();
    p.set(true);
    expect(beat).toHaveBeenCalledTimes(1);
    // switching it on again while it runs changes nothing
    p.set(true);
    expect(beat).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(90_000);
    expect(beat).toHaveBeenCalledTimes(4);
    p.set(false);
    vi.advanceTimersByTime(90_000);
    expect(beat).toHaveBeenCalledTimes(4);
    p.set(true);
    expect(beat).toHaveBeenCalledTimes(5);
  });

  it('a beat that fails does not stop the next one', async () => {
    const beat = vi.fn(async () => {
      throw new Error('offline');
    });
    const p = createPresenceBeat(beat, 30_000);
    p.set(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(beat).toHaveBeenCalledTimes(2);
  });
});

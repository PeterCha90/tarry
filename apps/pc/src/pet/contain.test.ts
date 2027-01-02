import { describe, expect, it, vi } from 'vitest';
import { createContainment } from './contain';

describe('work done every frame', () => {
  it('that fails is recovered from each time and logged once', () => {
    const recover = vi.fn();
    const log = vi.fn();
    const contained = createContainment(recover, log);
    const fail = () => {
      throw new Error('boom');
    };
    expect(contained(fail, 1)).toBe(1);
    expect(contained(fail, 1)).toBe(1);
    expect(recover).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(1);
    expect(contained(() => 2, 1)).toBe(2);
  });

  it('goes on when recovering fails too', () => {
    const log = vi.fn();
    const contained = createContainment(() => {
      throw new Error('worse');
    }, log);
    expect(
      contained(() => {
        throw new Error('bad');
      }, 0),
    ).toBe(0);
    expect(log).toHaveBeenCalledTimes(2);
  });
});

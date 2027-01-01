import { describe, expect, it } from 'vitest';
import { ADULT_WIDTH, stepWalker, type WalkerState } from './walker';

const area = { width: 1000 };
const walking = (over: Partial<WalkerState> = {}): WalkerState => ({ x: 400, dir: 1, mode: 'walk', until: 5, ...over });
const step = (s: WalkerState, dt: number, rand = 0.5, petWidth = ADULT_WIDTH, within = area) =>
  stepWalker(s, dt, within, petWidth, () => rand);

describe('stepWalker', () => {
  it('walks 40 px/s at adult size, slower when the pet is drawn smaller', () => {
    expect(step(walking(), 0.5).x).toBeCloseTo(420);
    expect(step(walking({ dir: -1 }), 0.5).x).toBeCloseTo(380);
    expect(step(walking(), 0.5, 0.5, ADULT_WIDTH * 0.6).x).toBeCloseTo(412);
  });

  it('turns at the right edge, and keeps walking', () => {
    const right = area.width - ADULT_WIDTH;
    expect(step(walking({ x: right - 1 }), 0.1)).toMatchObject({ x: right, dir: -1, mode: 'walk' });
    expect(step(walking({ x: right, dir: -1 }), 0.1).x).toBeLessThan(right);
  });

  it('turns at the left edge, and keeps walking', () => {
    expect(step(walking({ x: 1, dir: -1 }), 0.1)).toMatchObject({ x: 0, dir: 1, mode: 'walk' });
  });

  it('idles for 2 to 5 s when the walk is over', () => {
    expect(step(walking({ until: 0.05 }), 0.1, 0)).toMatchObject({ mode: 'idle', until: 2 });
    expect(step(walking({ until: 0.05 }), 0.1, 1)).toMatchObject({ mode: 'idle', until: 5 });
  });

  it('stands still while idle, then walks for 4 to 9 s', () => {
    const idle = walking({ mode: 'idle', until: 1 });
    expect(step(idle, 0.5)).toEqual({ ...idle, until: 0.5 });
    expect(step(idle, 1, 0)).toEqual({ ...idle, mode: 'walk', until: 4 });
    expect(step(idle, 1, 1)).toEqual({ ...idle, mode: 'walk', until: 9 });
  });

  it('stays idle in the middle when the area is narrower than the pet', () => {
    const narrow = { width: 100 };
    let s = step(walking(), 0.1, 0.5, ADULT_WIDTH, narrow);
    expect(s).toMatchObject({ x: (100 - ADULT_WIDTH) / 2, mode: 'idle' });
    for (let i = 0; i < 100; i++) s = step(s, 0.1, 0.5, ADULT_WIDTH, narrow);
    expect(s).toMatchObject({ x: (100 - ADULT_WIDTH) / 2, mode: 'idle' });
  });

  it('changes nothing when no time passes', () => {
    const s = walking({ until: 0 });
    expect(step(s, 0)).toEqual(s);
  });
});

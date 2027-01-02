import { describe, expect, it } from 'vitest';
import { fly, HOP, isDrag, readPlace, writePlace, type Flight, type Point } from './carry';

describe('carrying', () => {
  it('takes a shaky click for a click', () => {
    expect(isDrag({ x: 10, y: 10 }, { x: 13, y: 12 })).toBe(false);
    expect(isDrag({ x: 10, y: 10 }, { x: 17, y: 10 })).toBe(true);
  });
});

describe('fly', () => {
  it('goes up, over and down in an arc', () => {
    let s: { at: Point; flight: Flight } = { at: { x: 0, y: 0 }, flight: { vx: HOP.forward, vy: -HOP.up } };
    const path = Array.from({ length: 60 }, () => (s = fly(s.at, s.flight, 1 / 60)).at);
    const top = Math.min(...path.map(({ y }) => y));
    expect(top).toBeLessThan(-20);
    expect(top).toBeGreaterThan(-60);
    expect(path.at(-1)!.y).toBeGreaterThan(300);
    expect(path.at(-1)!.x).toBeCloseTo(HOP.forward, 5);
  });
});

describe('the place it was put', () => {
  it('comes back', () => {
    expect(readPlace(writePlace({ share: 0.25, feetY: null }))).toEqual({ share: 0.25, feetY: null });
    expect(readPlace(writePlace({ share: 1, feetY: 312 }))).toEqual({ share: 1, feetY: 312 });
  });

  it('is forgotten if it makes no sense', () => {
    for (const saved of [null, '', 'x', '-1', '{"share":7}', '{"share":"a"}', '[]', '{}']) expect(readPlace(saved)).toBeNull();
  });
});

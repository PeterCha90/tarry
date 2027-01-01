import { describe, expect, it } from 'vitest';
import { carryTo, fall, isDrag, readPlace, writePlace } from './carry';

const area = { width: 1000, height: 600 };

describe('carrying', () => {
  it('takes a shaky click for a click', () => {
    expect(isDrag({ x: 10, y: 10 }, { x: 13, y: 12 })).toBe(false);
    expect(isDrag({ x: 10, y: 10 }, { x: 17, y: 10 })).toBe(true);
  });

  it('follows the pointer, up is up, and stays on the screen', () => {
    expect(carryTo({ x: 100, lift: 0 }, { x: 50, y: -80 }, area, 170)).toEqual({ x: 150, lift: 80 });
    expect(carryTo({ x: 100, lift: 0 }, { x: -500, y: 90 }, area, 170)).toEqual({ x: 0, lift: 0 });
    expect(carryTo({ x: 100, lift: 0 }, { x: 5000, y: -5000 }, area, 170)).toEqual({ x: 830, lift: 430 });
  });

  it('falls faster and faster and stops on the ground', () => {
    let s = { lift: 300, speed: 0, landed: false };
    let frames = 0;
    for (let moved = 0; !s.landed; frames++) {
      const next = fall(s.lift, s.speed, 1 / 60);
      if (!next.landed) expect(s.lift - next.lift).toBeGreaterThan(moved);
      moved = s.lift - next.lift;
      s = next;
    }
    expect(s.lift).toBe(0);
    expect(frames / 60).toBeCloseTo(0.43, 1);
  });
});

describe('the place it was put', () => {
  it('comes back, also on another screen', () => {
    expect(readPlace(writePlace(415, 830), 830)).toBeCloseTo(415, 0);
    expect(readPlace(writePlace(830, 830), 300)).toBe(300);
  });

  it('is forgotten if it makes no sense', () => {
    for (const saved of [null, '', 'x', '-1', '7', 'NaN']) expect(readPlace(saved, 830)).toBeNull();
  });
});

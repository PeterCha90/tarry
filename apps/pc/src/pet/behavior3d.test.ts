import { describe, expect, it } from 'vitest';
import { directDog, pickRest, RISE_SECONDS, SIDE_HEADING, TIMING, type Rest } from './behavior3d';
import { startWalking, stepWalker, type WalkerState } from './walker';

const walking = startWalking(100, () => 0.5);
const sit: Rest = { action: 'sit', seconds: 8, angle: 0.45 };
const resting: WalkerState = { ...walking, phase: 'looking', facing: 0, speed: 0, t: 1, duration: 8 };

describe('directDog', () => {
  it('walks sideways, a little toward the viewer, and mirrors nothing', () => {
    expect(directDog(walking, null)).toEqual({ heading: SIDE_HEADING, action: 'walk' });
    expect(directDog({ ...walking, facing: -1, dir: -1 }, null).heading).toBe(-SIDE_HEADING);
    expect(SIDE_HEADING).toBeLessThan(Math.PI / 2);
  });

  it('faces the owner when it stops, and rests until just before it goes on', () => {
    expect(directDog(resting, null)).toEqual({ heading: 0, action: 'idle' });
    expect(directDog(resting, sit)).toEqual({ heading: 0.45, action: 'sit' });
    expect(directDog({ ...resting, t: 8 - RISE_SECONDS / 2 }, sit).action).toBe('idle');
  });
});

describe('pickRest', () => {
  it('has every kind of rest and never falls off the end', () => {
    const picked = new Set(Array.from({ length: 200 }, (_, i) => pickRest(() => i / 200).action));
    expect([...picked].sort()).toEqual(['bark', 'beg', 'happy', 'idle', 'lie', 'sit', 'spin', 'sulk']);
    expect(pickRest(() => 1 - 1e-12).seconds).toBeGreaterThan(0);
  });
});

describe('the walker with the timing of the 3D dog', () => {
  it('takes that long to turn, and never leaves the area or jumps', () => {
    const pet = { width: 170, pace: 78, timing: TIMING };
    let s: WalkerState = { ...startWalking(0, () => 0.9), untilRest: Infinity, untilGlance: Infinity };
    let turning = 0;
    for (let i = 0; i < 60 * 20; i++) {
      const next = { ...stepWalker(s, 1 / 60, { width: 700 }, pet, () => 0.9), untilGlance: Infinity };
      expect(Math.abs(next.x - s.x)).toBeLessThanOrEqual(78 / 60 + 1e-6);
      expect(next.x).toBeGreaterThanOrEqual(0);
      expect(next.x).toBeLessThanOrEqual(530);
      if (next.dir === 1 && next.phase === 'turning') turning += 1 / 60;
      s = next;
      if (s.dir === -1) break;
    }
    expect(s.dir).toBe(-1);
    expect(turning).toBeCloseTo(TIMING.turn, 1);
  });
});

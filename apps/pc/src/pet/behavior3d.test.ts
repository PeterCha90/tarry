import { describe, expect, it } from 'vitest';
import { directDog, isThere, SIDE_HEADING, standAt, steer, TIMING } from './behavior3d';
import { startMind, type Mind } from './mind';
import { startWalking, stepWalker, type WalkerState } from './walker';

const walking = startWalking(300, () => 0.5);
const mind = startMind(() => 0.5);
const pet = { width: 170, pace: 78, timing: TIMING };
const step = (w: WalkerState, walk: boolean) => stepWalker(steer(w, walk), 1 / 60, { width: 9000 }, pet, () => 0.5);

describe('directDog', () => {
  it('walks sideways, a little toward the viewer, and mirrors nothing', () => {
    expect(directDog(walking, mind)).toEqual({ heading: SIDE_HEADING, action: 'walk' });
    expect(directDog({ ...walking, facing: -1, dir: -1 }, mind).heading).toBe(-SIDE_HEADING);
    expect(SIDE_HEADING).toBeLessThan(Math.PI / 2);
  });

  it('does what it is in the mood for once it faces the owner, and joy does not wait', () => {
    const turning: WalkerState = { ...walking, phase: 'turning', facing: 0.5, target: 0 };
    const sulks: Mind = { ...mind, mood: 'sulking' };
    expect(directDog(turning, sulks).action).toBe('idle');
    expect(directDog(turning, { ...mind, mood: 'happy' }).action).toBe('happy');
    expect(directDog(standAt(walking, 50), sulks).action).toBe('sulk');
    expect(directDog(standAt(walking, 50), sulks).heading).toBeGreaterThan(0.2);
  });
});

describe('steer', () => {
  it('stops it from any phase without a jump, and holds it there until it may go on', () => {
    for (const after of [5, 40, 60, 100, 160, 200, 260]) {
      let w = { ...walking, x: 4000 };
      // Out of a stop again, so that the later ones find it standing, turning and setting off.
      for (let i = 0; i < 200; i++) w = step(w, false);
      for (let i = 0; i < after; i++) w = step(w, true);
      for (let i = 0; i < 60 * 4; i++) {
        const next = step(w, false);
        expect(Math.abs(next.x - w.x)).toBeLessThanOrEqual(Math.max(w.speed, next.speed) * (78 / 60) + 0.05);
        w = next;
      }
      expect(isThere(w)).toBe(true);
      const { x } = w;
      for (let i = 0; i < 60 * 30; i++) w = step(w, false);
      expect(w.x).toBe(x);
      for (let i = 0; i < 60 * 4; i++) w = step(w, true);
      expect(w.phase).toBe('walking');
    }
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

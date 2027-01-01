import { describe, expect, it } from 'vitest';
import {
  ADULT_WIDTH,
  MAX_STEP,
  PAUSE_SECONDS,
  SLOW_SECONDS,
  START_SECONDS,
  stepWalker,
  TURN_SECONDS,
  type WalkerPhase,
  type WalkerState,
} from './walker';

const area = { width: 1000 };
const right = area.width - ADULT_WIDTH;
const FRAME = 1 / 60;
/** About the pace of a grown pet, in px/s. */
const PACE = 65;
const grown = { width: ADULT_WIDTH, pace: PACE };
const walking = (over: Partial<WalkerState> = {}): WalkerState => ({
  x: 400,
  dir: 1,
  facing: 1,
  speed: 1,
  phase: 'walking',
  t: 0,
  duration: 5,
  turn: false,
  ...over,
});
const step = (s: WalkerState, dt: number, rand = 0.5, pet = grown, within = area) =>
  stepWalker(s, dt, within, pet, () => rand);

/** Frames from `s` until `stop` says so, the start included. */
function run(s: WalkerState, stop: (s: WalkerState, previous: WalkerState) => boolean, rand = 0.5, dt = FRAME) {
  const frames = [s];
  while (frames.length < 2000) {
    const previous = frames.at(-1)!;
    const next = step(previous, dt, rand);
    frames.push(next);
    if (stop(next, previous)) return frames;
  }
  throw new Error('never stopped');
}
const backAtFullSpeed = (s: WalkerState, previous: WalkerState) => previous.phase === 'starting' && s.phase === 'walking';
/** A whole turn at an edge, from a little before the slowing begins. */
const edgeTurn = (dir: 1 | -1, rand = 0.5) =>
  run(walking({ x: dir === 1 ? right - 20 : 20, dir, facing: dir }), backAtFullSpeed, rand);
const pairs = (frames: WalkerState[]) => frames.slice(1).map((s, i) => [frames[i]!, s] as const);
const phasesOf = (frames: WalkerState[]) => frames.map((s) => s.phase).filter((p, i, all) => p !== all[i - 1]);

describe('stepWalker', () => {
  it('walks at the pace it is given', () => {
    expect(step(walking(), 0.1).x).toBeCloseTo(406.5);
    expect(step(walking({ dir: -1 }), 0.1).x).toBeCloseTo(393.5);
    expect(step(walking(), 0.1, 0.5, { width: ADULT_WIDTH * 0.6, pace: 24 }).x).toBeCloseTo(402.4);
  });

  it.each([1, -1] as const)('turns around at the edge in order (heading %i)', (dir) => {
    const frames = edgeTurn(dir);
    expect(phasesOf(frames)).toEqual(['walking', 'slowing', 'standing', 'turning', 'starting', 'walking']);
    expect(frames.at(-1)).toMatchObject({ dir: -dir, facing: -dir, speed: 1 });
    // it stands at the edge itself, having eased into it
    expect(frames.find((s) => s.phase === 'standing')!.x).toBeCloseTo(dir === 1 ? right : 0);
  });

  it('changes speed without a jump', () => {
    // The steepest part of a 0.4 s ease from 65 px/s is 244 px/s², or 4.06 px/s in one frame.
    const speeds = pairs(edgeTurn(1)).map(([a, b]) => Math.abs(b.x - a.x) / FRAME);
    speeds.slice(1).forEach((v, i) => expect(Math.abs(v - speeds[i]!)).toBeLessThan(4.1));
    for (const [a, b] of pairs(edgeTurn(1))) expect(Math.abs(b.speed - a.speed) * PACE).toBeLessThan(4.1);
  });

  it('never leaves the area', () => {
    for (const dir of [1, -1] as const) {
      for (const s of edgeTurn(dir)) {
        expect(s.x).toBeGreaterThanOrEqual(0);
        expect(s.x).toBeLessThanOrEqual(right);
      }
    }
  });

  it('turns on the spot, through the front, at an even pace', () => {
    const turning = pairs(edgeTurn(1)).filter(([a]) => a.phase === 'turning');
    for (const [a, b] of turning) {
      // the frame that ends the turn also has the first moment of the start
      if (b.phase === 'turning') expect(b.x).toBe(a.x);
      expect(b.facing).toBeLessThan(a.facing);
    }
    // the first turning frame may already have a moment of the turn in it
    expect(turning[0]![0].facing).toBeGreaterThan(0.9);
    expect(turning.at(-1)![1].facing).toBe(-1);
    expect(turning.some(([a, b]) => a.facing > 0 && b.facing <= 0)).toBe(true);
    // the views share the time, so facing moves the same amount each frame (the last may be a part of one)
    for (const [a, b] of turning.slice(0, -1)) expect(a.facing - b.facing).toBeCloseTo((2 * FRAME) / TURN_SECONDS);
  });

  it('never flips the picture in one frame', () => {
    for (const dir of [1, -1] as const) {
      for (const [a, b] of pairs(edgeTurn(dir))) expect(Math.abs(b.facing - a.facing)).toBeLessThan(0.08);
    }
  });

  it.each([
    [0, 0.3],
    [1, 0.6],
  ])('takes the stated time to turn around (rand %d)', (rand, beat) => {
    const frames = edgeTurn(1, rand);
    const seconds = (phase: WalkerPhase) => frames.filter((s) => s.phase === phase).length * FRAME;
    const expected = { slowing: SLOW_SECONDS, standing: beat, turning: TURN_SECONDS, starting: START_SECONDS };
    for (const [phase, length] of Object.entries(expected)) {
      expect(Math.abs(seconds(phase as WalkerPhase) - length)).toBeLessThanOrEqual(2 * FRAME);
    }
  });

  it('goes through every phase in order on late frames', () => {
    const frames = run(walking({ x: right - 20 }), backAtFullSpeed, 0, 0.5);
    expect(phasesOf(frames)).toEqual(['walking', 'slowing', 'standing', 'turning', 'starting', 'walking']);
    for (const s of frames) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(right);
      expect(Math.abs(s.facing)).toBeLessThanOrEqual(1);
    }
  });

  it('advances no more than MAX_STEP on one late frame', () => {
    expect(step(walking(), 30)).toEqual(step(walking(), MAX_STEP));
  });

  it('rests away from the edges, then carries on the same way', () => {
    // rand 0.5: no turn
    const frames = run(walking({ duration: 0.5 }), backAtFullSpeed);
    expect(phasesOf(frames)).toEqual(['walking', 'slowing', 'standing', 'starting', 'walking']);
    expect(frames.at(-1)).toMatchObject({ dir: 1, facing: 1 });
    const rest = frames.find((s) => s.phase === 'standing')!.duration;
    expect(rest).toBeCloseTo((PAUSE_SECONDS.min + PAUSE_SECONDS.max) / 2);
  });

  it('sometimes turns away from the edges', () => {
    const frames = run(walking({ duration: 0.5 }), backAtFullSpeed, 0.1);
    expect(phasesOf(frames)).toContain('turning');
    expect(frames.at(-1)).toMatchObject({ dir: -1 });
    expect(frames.at(-1)!.x).toBeLessThan(right - 100);
  });

  it('turns after a rest that ends too close to the edge to set off', () => {
    const resting = walking({ x: right - 5, phase: 'standing', speed: 0, t: 1.95, duration: 2 });
    expect(step(resting, 0.1).phase).toBe('turning');
  });

  it('stays idle in the middle when the area is narrower than the pet', () => {
    const narrow = { width: 100 };
    let s = step(walking(), 0.1, 0.5, grown, narrow);
    for (let i = 0; i < 100; i++) s = step(s, 0.1, 0.5, grown, narrow);
    expect(s).toMatchObject({ x: (100 - ADULT_WIDTH) / 2, phase: 'standing', speed: 0, facing: 1 });
  });

  it('changes nothing when no time passes', () => {
    const s = walking({ duration: 0 });
    expect(step(s, 0)).toEqual(s);
  });
});

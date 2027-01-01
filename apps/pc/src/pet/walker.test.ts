import { describe, expect, it } from 'vitest';
import {
  ADULT_WIDTH,
  MAX_STEP,
  PAUSE_SECONDS,
  SLOW_SECONDS,
  START_SECONDS,
  stepWalker,
  TURN_SECONDS,
  WALK_SPEED,
  type WalkerPhase,
  type WalkerState,
} from './walker';

const area = { width: 1000 };
const right = area.width - ADULT_WIDTH;
const FRAME = 1 / 60;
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
const step = (s: WalkerState, dt: number, rand = 0.5, petWidth = ADULT_WIDTH, within = area) =>
  stepWalker(s, dt, within, petWidth, () => rand);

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
  it('walks 40 px/s at adult size, slower when the pet is drawn smaller', () => {
    expect(step(walking(), 0.1).x).toBeCloseTo(404);
    expect(step(walking({ dir: -1 }), 0.1).x).toBeCloseTo(396);
    expect(step(walking(), 0.1, 0.5, ADULT_WIDTH * 0.6).x).toBeCloseTo(402.4);
  });

  it.each([1, -1] as const)('turns around at the edge in order (heading %i)', (dir) => {
    const frames = edgeTurn(dir);
    expect(phasesOf(frames)).toEqual(['walking', 'slowing', 'standing', 'turning', 'starting', 'walking']);
    expect(frames.at(-1)).toMatchObject({ dir: -dir, facing: -dir, speed: 1 });
    // it stands at the edge itself, having eased into it
    expect(frames.find((s) => s.phase === 'standing')!.x).toBeCloseTo(dir === 1 ? right : 0);
  });

  it('changes speed without a jump', () => {
    // The steepest part of a 0.4 s ease from 40 px/s is 150 px/s², or 2.5 px/s in one frame.
    const speeds = pairs(edgeTurn(1)).map(([a, b]) => Math.abs(b.x - a.x) / FRAME);
    speeds.slice(1).forEach((v, i) => expect(Math.abs(v - speeds[i]!)).toBeLessThan(2.6));
    for (const [a, b] of pairs(edgeTurn(1))) expect(Math.abs(b.speed - a.speed) * WALK_SPEED).toBeLessThan(2.6);
  });

  it('never leaves the area', () => {
    for (const dir of [1, -1] as const) {
      for (const s of edgeTurn(dir)) {
        expect(s.x).toBeGreaterThanOrEqual(0);
        expect(s.x).toBeLessThanOrEqual(right);
      }
    }
  });

  it('turns on the spot, through edge-on, in one direction', () => {
    const turning = pairs(edgeTurn(1)).filter(([a]) => a.phase === 'turning');
    for (const [a, b] of turning) {
      expect(b.x).toBe(a.x);
      expect(b.facing).toBeLessThan(a.facing);
    }
    expect(turning[0]![0].facing).toBe(1);
    expect(turning.at(-1)![1].facing).toBe(-1);
    expect(turning.some(([a, b]) => a.facing > 0 && b.facing <= 0)).toBe(true);
    // eased: slower at the start than through the middle
    const change = turning.map(([a, b]) => a.facing - b.facing);
    expect(change[0]!).toBeLessThan(change[Math.floor(change.length / 2)]! / 3);
  });

  it('never flips the picture in one frame', () => {
    for (const dir of [1, -1] as const) {
      for (const [a, b] of pairs(edgeTurn(dir))) expect(Math.abs(b.facing - a.facing)).toBeLessThan(0.15);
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
    let s = step(walking(), 0.1, 0.5, ADULT_WIDTH, narrow);
    for (let i = 0; i < 100; i++) s = step(s, 0.1, 0.5, ADULT_WIDTH, narrow);
    expect(s).toMatchObject({ x: (100 - ADULT_WIDTH) / 2, phase: 'standing', speed: 0, facing: 1 });
  });

  it('changes nothing when no time passes', () => {
    const s = walking({ duration: 0 });
    expect(step(s, 0)).toEqual(s);
  });
});

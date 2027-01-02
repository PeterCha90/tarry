import { describe, expect, it } from 'vitest';
import {
  ADULT_WIDTH,
  EDGE_LOOK_SECONDS,
  GLANCE_EVERY_SECONDS,
  GLANCE_SECONDS,
  MAX_STEP,
  QUARTER_FACING,
  REST_SECONDS,
  SLOW_SECONDS,
  START_SECONDS,
  startWalking,
  stepWalker,
  TURN_SECONDS,
  type WalkerPhase,
  type WalkerState,
} from './walker';
import { frontScale, turnView } from './turn';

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
  target: 1,
  speed: 1,
  phase: 'walking',
  t: 0,
  duration: 0,
  stop: 'edge',
  // far off, unless a test is about them
  untilRest: 100,
  untilGlance: 100,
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
  run(walking({ x: dir === 1 ? right - 20 : 20, dir, facing: dir, target: dir }), backAtFullSpeed, rand);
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
    [0.3, 0.39],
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
    const frames = run(walking({ x: right - 20 }), backAtFullSpeed, 0.5, 0.5);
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

  it('looks at the owner in the middle when the area is narrower than the pet', () => {
    const narrow = { width: 100 };
    let s = step(walking(), 0.1, 0.5, grown, narrow);
    for (let i = 0; i < 100; i++) s = step(s, 0.1, 0.5, grown, narrow);
    expect(s).toMatchObject({ x: (100 - ADULT_WIDTH) / 2, phase: 'looking', speed: 0, facing: 0 });
  });

  it('changes nothing when no time passes', () => {
    const s = walking({ untilRest: 0 });
    expect(step(s, 0)).toEqual(s);
  });
});

const views = (s: WalkerState) => turnView(s.facing).map((l) => l.view + (l.mirrored ? ' mirrored' : ''));

/** A repeatable source (mulberry32). */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A long life at 60 fps (or `dt`), with every kind of stop in it. */
function live(seed: number, minutes: number, dt = FRAME) {
  const rand = seeded(seed);
  const frames = [startWalking(400, rand)];
  for (let i = 0; i < (minutes * 60) / dt; i++) frames.push(stepWalker(frames.at(-1)!, dt, area, grown, rand));
  return frames;
}

describe('facing the owner', () => {
  const life = live(1, 30);
  /** The frames of each unbroken look, with the walking time since the look before it. */
  const looks = () => {
    const found: { walked: number; frames: WalkerState[]; before: WalkerState; after: WalkerState[] }[] = [];
    let walked = 0;
    life.forEach((s, i) => {
      if (s.phase === 'walking') walked += FRAME;
      if (s.phase !== 'looking') return;
      if (life[i - 1]!.phase !== 'looking') {
        const end = life.findIndex((f, j) => j > i && f.phase !== 'looking');
        if (end < 0) return;
        const off = life.findIndex((f, j) => j > end && f.phase === 'walking');
        if (off < 0) return;
        found.push({ walked, frames: life.slice(i, end), before: life[i - 1]!, after: life.slice(end, off + 1) });
        walked = 0;
      }
    });
    return found;
  };
  const of = (stop: WalkerState['stop']) => looks().filter((l) => l.frames[0]!.stop === stop);

  it('turns to the front when it rests, and holds it for the rest', () => {
    expect(of('rest').length).toBeGreaterThan(20);
    for (const { frames } of of('rest')) {
      const { duration } = frames[0]!;
      expect(duration).toBeGreaterThanOrEqual(REST_SECONDS.min);
      expect(duration).toBeLessThanOrEqual(REST_SECONDS.max);
      expect(Math.abs(frames.length * FRAME - duration)).toBeLessThanOrEqual(2 * FRAME);
      for (const s of frames) expect(views(s)).toEqual(['front']);
    }
  });

  it('leaves a rest either way', () => {
    const changed = of('rest').map(({ before, after }) => after.at(-1)!.dir !== before.dir);
    expect(changed).toContain(true);
    expect(changed).toContain(false);
  });

  it('glances in the three-quarter view for a second, then walks on the same way', () => {
    expect(of('glance').length).toBeGreaterThan(50);
    for (const { frames, before, after } of of('glance')) {
      expect(Math.abs(frames.length * FRAME - GLANCE_SECONDS)).toBeLessThanOrEqual(2 * FRAME);
      expect(frames[0]!.facing).toBeCloseTo(before.dir * QUARTER_FACING);
      for (const s of frames) expect(views(s)).toEqual([before.dir === 1 ? 'quarter' : 'quarter mirrored']);
      expect(after.at(-1)!.dir).toBe(before.dir);
    }
  });

  it('glances 6 to 12 s of walking after the last look', () => {
    // 0.6 s more when the time is up too close to an edge, and the look waits for the turn there
    for (const { walked, frames } of looks().slice(1)) {
      expect(walked).toBeLessThanOrEqual(GLANCE_EVERY_SECONDS.max + 0.65);
      if (frames[0]!.stop === 'glance') expect(walked).toBeGreaterThanOrEqual(GLANCE_EVERY_SECONDS.min - 2 * FRAME);
    }
  });

  it('stops on the front in some of the edge turns', () => {
    const turns = life.filter((s, i) => s.phase === 'standing' && life[i - 1]!.phase !== 'standing' && s.stop === 'edge').length;
    const share = of('edge').length / turns;
    expect(share).toBeGreaterThan(0.2);
    expect(share).toBeLessThan(0.65);
    for (const { frames } of of('edge')) {
      expect(frames[0]!.duration).toBeGreaterThanOrEqual(EDGE_LOOK_SECONDS.min);
      expect(frames[0]!.duration).toBeLessThanOrEqual(EDGE_LOOK_SECONDS.max);
      for (const s of frames) expect(views(s)).toEqual(['front']);
    }
  });

  it.each([
    [FRAME, 30],
    [0.5, 120],
  ])('only moves while showing the side it walks toward (frames of %d s)', (dt, minutes) => {
    for (const s of dt === FRAME ? life : live(2, minutes, dt)) {
      if (s.speed > 0 || s.phase === 'walking' || s.phase === 'starting') {
        expect(views(s)).toEqual([s.dir === 1 ? 'side' : 'side mirrored']);
      }
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(right);
    }
  });

  it('keeps speed, picture and breathing continuous all along', () => {
    let speed = PACE;
    for (const [a, b] of pairs(life)) {
      const now = Math.abs(b.x - a.x) / FRAME;
      expect(Math.abs(now - speed)).toBeLessThan(4.1);
      speed = now;
      expect(Math.abs(b.facing - a.facing)).toBeLessThan(0.08);
      expect(turnView(b.facing).reduce((sum, l) => sum + l.alpha, 0)).toBeCloseTo(1);
      expect(Math.abs(frontScale(b) - frontScale(a))).toBeLessThan(0.002);
    }
  });

  it('breathes about 1 percent while it holds the front, and settles on arriving', () => {
    const { frames } = of('rest').find((l) => l.frames[0]!.duration > 3.5)!;
    const scales = frames.map(frontScale);
    expect(Math.min(...scales.slice(0, 15))).toBeLessThan(0.995);
    expect(Math.max(...scales)).toBeGreaterThan(1.008);
    expect(Math.max(...scales)).toBeLessThan(1.011);
    expect(frontScale(life.find((s) => s.phase === 'walking')!)).toBe(1);
  });
});

/**
 * Where the pet is along the bottom of the screen and what it is doing. It never bounces: it slows, stands,
 * turns on the spot and starts again. The owner is in front of the screen, so a stop is mostly a look at them:
 * the turn goes as far as a view toward the viewer (`looking`), holds, and goes on to a side.
 */
export type WalkerPhase = 'walking' | 'slowing' | 'standing' | 'turning' | 'looking' | 'starting';
/** Why it stops: it reached an edge, it rests, or it only glances at the owner on the way. */
export type WalkerStop = 'edge' | 'rest' | 'glance';

export interface WalkerState {
  /** Left edge of the drawn pet, in px from the left of the area. */
  x: number;
  /** The way it walks. Changes when a turn is over. */
  dir: 1 | -1;
  /** Which way it looks: 1 right, 0 the viewer, -1 left, and in between. `turnView` picks the picture. */
  facing: number;
  /** The `facing` a turn is on its way to, or holds. */
  target: number;
  /** Share of the walking speed, 0..1. */
  speed: number;
  phase: WalkerPhase;
  /** Seconds spent in this phase. */
  t: number;
  /** How long `standing` and `looking` last. The other phases end by themselves. */
  duration: number;
  stop: WalkerStop;
  /** Seconds of walking until the next rest. */
  untilRest: number;
  /** Seconds of walking until the next glance. Every look at the owner starts it again. */
  untilGlance: number;
}

/** Drawn width of a grown pet, in px. */
export const ADULT_WIDTH = 170;
/** Most time one call advances, in s, so a late frame does not run through a stop. */
export const MAX_STEP = 0.1;

export const SLOW_SECONDS = 0.4;
export const TURN_SECONDS = 0.45;
export const START_SECONDS = 0.4;
/** The stand on the side view before turning. */
export const BEAT_SECONDS = { min: 0.3, max: 0.6 };
/** Walking time between rests, and how long one looks at the owner. */
export const REST_EVERY_SECONDS = { min: 15, max: 30 };
export const REST_SECONDS = { min: 2, max: 5 };
/** Walking time from one look at the owner to the next glance. */
export const GLANCE_EVERY_SECONDS = { min: 6, max: 12 };
export const GLANCE_SECONDS = 1;
/** How often a turn at an edge stops on the front view, and for how long. */
const EDGE_LOOK_CHANCE = 0.3;
export const EDGE_LOOK_SECONDS = { min: 0.6, max: 1.2 };
/** `facing` of the middle of the three-quarter view, facing right. */
export const QUARTER_FACING = 1 - (2 * 0.095) / TURN_SECONDS;
const EPSILON = 1e-9;

/** How long a full turn from side to side, slowing down and setting off take, in s. */
export interface WalkerTiming {
  turn: number;
  slow: number;
  start: number;
}
const TIMING: WalkerTiming = { turn: TURN_SECONDS, slow: SLOW_SECONDS, start: START_SECONDS };

const between = ({ min, max }: { min: number; max: number }, rand: () => number) => min + (max - min) * rand();
const smooth = (u: number) => u * u * (3 - 2 * u);
/** Integral of `smooth` from 0 to `u`: how far a start has got, as a share of one second at full speed. */
const smoothArea = (u: number) => u * u * u - (u * u * u * u) / 2;

/** A pet setting off to the right from `x`, at full speed. */
export function startWalking(x: number, rand: () => number): WalkerState {
  return {
    x,
    dir: 1,
    facing: 1,
    target: 1,
    speed: 1,
    phase: 'walking',
    t: 0,
    duration: 0,
    stop: 'edge',
    untilRest: between(REST_EVERY_SECONDS, rand),
    untilGlance: between(GLANCE_EVERY_SECONDS, rand),
  };
}

/** `rand` returns 0..1 and is only asked when a stop moves on. */
export function stepWalker(
  s: WalkerState,
  dt: number,
  area: { width: number },
  /** `pace` is its full walking speed in px/s (see `walkPace`). */
  pet: { width: number; pace: number; timing?: WalkerTiming },
  rand: () => number,
): WalkerState {
  if (dt <= 0) return s;
  const { width: petWidth, pace, timing = TIMING } = pet;
  /** How far `facing` moves in a second. */
  const turnRate = 2 / timing.turn;
  const right = area.width - petWidth;
  /** Distance it takes to stop, or to set off if that is more. */
  const brake = (pace * Math.max(timing.slow, timing.start)) / 2;
  if (right < 4 * brake) {
    // No room to walk: look at the owner, in the middle if the area is narrower than the pet.
    const x = right < 0 ? right / 2 : Math.min(Math.max(s.x, 0), right);
    return { ...s, x, facing: 0, target: 0, speed: 0, phase: 'looking', t: s.phase === 'looking' ? s.t + Math.min(dt, MAX_STEP) : 0, duration: Infinity };
  }

  let { x, dir, facing, target, speed, phase, t, duration, stop, untilRest, untilGlance } = s;
  x = Math.min(Math.max(x, 0), right);
  let left = Math.min(dt, MAX_STEP);
  const roomToward = (way: 1 | -1) => (way === 1 ? right - x : x);
  const enter = (next: WalkerPhase) => {
    phase = next;
    t = 0;
  };
  /** Spends time in a phase that is `length` long and says how far through it that gets, before and after. */
  const advance = (length: number) => {
    const from = Math.min(t / length, 1);
    const use = Math.max(0, Math.min(left, length - t));
    t += use;
    left -= use;
    const done = t >= length - EPSILON;
    return { from, to: done ? 1 : t / length, done };
  };
  const turnTo = (next: number) => {
    target = next;
    enter('turning');
  };

  while (left > EPSILON) {
    if (phase === 'walking') {
      speed = 1;
      const gap = Math.max(0, roomToward(dir) - brake);
      // A glance needs room to set off and stop again. Without it, the edge comes first.
      const glanceIn = untilGlance > EPSILON ? untilGlance : gap >= 2 * brake ? 0 : Infinity;
      const use = Math.max(0, Math.min(left, gap / pace, untilRest, glanceIn));
      x += dir * pace * use;
      t += use;
      left -= use;
      untilRest -= use;
      untilGlance -= use;
      const after = roomToward(dir) - brake;
      const next = untilRest <= EPSILON ? 'rest' : after <= EPSILON ? 'edge' : untilGlance <= EPSILON && after >= 2 * brake ? 'glance' : null;
      if (next) {
        stop = next;
        enter('slowing');
      }
    } else if (phase === 'slowing') {
      const { from, to, done } = advance(timing.slow);
      x += dir * pace * timing.slow * (to - from - (smoothArea(to) - smoothArea(from)));
      speed = 1 - smooth(to);
      if (done) {
        duration = between(BEAT_SECONDS, rand);
        enter('standing');
      }
    } else if (phase === 'standing') {
      speed = 0;
      if (advance(duration).done) {
        if (stop === 'rest') turnTo(0);
        else if (stop === 'glance') turnTo(dir * QUARTER_FACING);
        // a glance that had no room before this edge happens here
        else turnTo(untilGlance <= EPSILON || rand() < EDGE_LOOK_CHANCE ? 0 : -dir);
      }
    } else if (phase === 'turning') {
      const way = Math.sign(target - facing);
      const need = Math.abs(target - facing) / turnRate;
      const use = Math.min(left, need);
      t += use;
      left -= use;
      facing = use >= need - EPSILON ? target : facing + way * use * turnRate;
      if (facing !== target) continue;
      if (target === 1 || target === -1) {
        dir = target;
        enter('starting');
      } else {
        untilGlance = between(GLANCE_EVERY_SECONDS, rand);
        if (stop === 'rest') untilRest = between(REST_EVERY_SECONDS, rand);
        duration = stop === 'glance' ? GLANCE_SECONDS : between(stop === 'rest' ? REST_SECONDS : EDGE_LOOK_SECONDS, rand);
        enter('looking');
      }
    } else if (phase === 'looking') {
      if (advance(duration).done) {
        let leave: 1 | -1 = stop === 'glance' ? dir : stop === 'edge' ? (dir === 1 ? -1 : 1) : rand() < 0.5 ? 1 : -1;
        if (roomToward(leave) < 2 * brake) leave = leave === 1 ? -1 : 1;
        turnTo(leave);
      }
    } else {
      const { from, to, done } = advance(timing.start);
      x += dir * pace * timing.start * (smoothArea(to) - smoothArea(from));
      speed = smooth(to);
      if (done) enter('walking');
    }
    x = Math.min(Math.max(x, 0), right);
  }
  return { x, dir, facing, target, speed, phase, t, duration, stop, untilRest, untilGlance };
}

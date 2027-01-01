/**
 * Where the pet is along the bottom of the screen and what it is doing. A turn is a sequence, never a
 * bounce: slowing, standing, turning on the spot, starting.
 */
export type WalkerPhase = 'walking' | 'slowing' | 'standing' | 'turning' | 'starting';

export interface WalkerState {
  /** Left edge of the drawn pet, in px from the left of the area. */
  x: number;
  /** The way it walks. Changes when a turn is over. */
  dir: 1 | -1;
  /** Which way it looks: 1 right, -1 left, in between only while turning, when `turnView` picks the picture. */
  facing: number;
  /** Share of the walking speed, 0..1. */
  speed: number;
  phase: WalkerPhase;
  /** Seconds spent in this phase. */
  t: number;
  /** How long `walking` and `standing` last. The other phases have fixed lengths. */
  duration: number;
  /** Whether this stop ends in a turn. */
  turn: boolean;
}

/** Drawn width of a grown pet, in px. */
export const ADULT_WIDTH = 170;
/** Most time one call advances, in s. Shorter than any phase, so a late frame cannot skip one. */
export const MAX_STEP = 0.1;

export const SLOW_SECONDS = 0.4;
export const TURN_SECONDS = 0.45;
export const START_SECONDS = 0.4;
/** The stand before a turn. */
export const BEAT_SECONDS = { min: 0.3, max: 0.6 };
/** A rest after which the pet usually carries on. */
export const PAUSE_SECONDS = { min: 2, max: 5 };
export const WALK_SECONDS = { min: 4, max: 9 };
/** How often a stop away from the edges is a turn. */
const TURN_CHANCE = 0.3;
const EPSILON = 1e-9;

const between = ({ min, max }: { min: number; max: number }, rand: () => number) => min + (max - min) * rand();
const smooth = (u: number) => u * u * (3 - 2 * u);
/** Integral of `smooth` from 0 to `u`: how far a start has got, as a share of one second at full speed. */
const smoothArea = (u: number) => u * u * u - (u * u * u * u) / 2;

/** `rand` returns 0..1 and is only asked when the pet stops or sets off. */
export function stepWalker(
  s: WalkerState,
  dt: number,
  area: { width: number },
  /** `pace` is its full walking speed in px/s (see `walkPace`). */
  pet: { width: number; pace: number },
  rand: () => number,
): WalkerState {
  if (dt <= 0) return s;
  const { width: petWidth, pace } = pet;
  const right = area.width - petWidth;
  /** Distance it takes to stop. Starting covers as much. */
  const brake = (pace * SLOW_SECONDS) / 2;
  if (right < 2 * brake) {
    // No room to walk: stand, in the middle if the area is narrower than the pet.
    const x = right < 0 ? right / 2 : Math.min(Math.max(s.x, 0), right);
    return { ...s, x, facing: s.dir, speed: 0, phase: 'standing', t: 0, duration: 0, turn: false };
  }

  let { x, dir, facing, speed, phase, t, duration, turn } = s;
  x = Math.min(Math.max(x, 0), right);
  let left = Math.min(dt, MAX_STEP);
  const room = () => (dir === 1 ? right - x : x);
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

  while (left > EPSILON) {
    if (phase === 'walking') {
      speed = 1;
      const gap = Math.max(0, room() - brake);
      const use = Math.max(0, Math.min(left, duration - t, gap / pace));
      x += dir * pace * use;
      t += use;
      left -= use;
      const atEdge = room() - brake <= EPSILON;
      if (atEdge || t >= duration - EPSILON) {
        turn = atEdge;
        enter('slowing');
      }
    } else if (phase === 'slowing') {
      const { from, to, done } = advance(SLOW_SECONDS);
      x += dir * pace * SLOW_SECONDS * (to - from - (smoothArea(to) - smoothArea(from)));
      speed = 1 - smooth(to);
      if (done) {
        turn ||= rand() < TURN_CHANCE;
        duration = between(turn ? BEAT_SECONDS : PAUSE_SECONDS, rand);
        enter('standing');
      }
    } else if (phase === 'standing') {
      speed = 0;
      if (advance(Math.max(duration, EPSILON)).done) {
        // Too close to the edge to set off and stop again: it has to turn.
        turn ||= room() < 2 * brake;
        enter(turn ? 'turning' : 'starting');
      }
    } else if (phase === 'turning') {
      const { to, done } = advance(TURN_SECONDS);
      // even, so that the views of the turn get their share of time
      facing = dir * (1 - 2 * to);
      if (done) {
        dir = dir === 1 ? -1 : 1;
        facing = dir;
        turn = false;
        enter('starting');
      }
    } else {
      const { from, to, done } = advance(START_SECONDS);
      x += dir * pace * START_SECONDS * (smoothArea(to) - smoothArea(from));
      speed = smooth(to);
      if (done) {
        duration = between(WALK_SECONDS, rand);
        enter('walking');
      }
    }
    x = Math.min(Math.max(x, 0), right);
  }
  return { x, dir, facing, speed, phase, t, duration, turn };
}

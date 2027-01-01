/** Between the dog's mind, which wants things, and the walker, which is in charge of where it is and when it turns. */
import type { ActionName } from '@tarry/pet/dog3d';
import { actionOf, type Mind } from './mind';
import type { WalkerPhase, WalkerState, WalkerTiming } from './walker';

/** A real turn takes steps, so it takes longer than the drawn one. */
export const TIMING: WalkerTiming = { turn: 1.5, slow: 0.65, start: 0.95 };
/** Heading of a dog that walks along the edge: a little toward the viewer, so that it shows its face. */
export const SIDE_HEADING = (76 * Math.PI) / 180;
/** How far it stands turned from the owner, so that its body shows too. */
const ANGLE: Partial<Record<Mind['mood'], number>> = { begging: 0.1, begging: 0.4, sulking: 0.7, held: 0.5, alert: 0.25, happy: 0.35 };

export const isWalking = (phase: WalkerPhase) => phase === 'walking' || phase === 'slowing' || phase === 'starting';
/** Whether it stands in front of the owner. */
export const isThere = (w: WalkerState) => w.phase === 'looking' && w.facing === 0;

/** Lets the walker walk, or brings it to a stand facing the owner from whatever it is doing. Call it before each step. */
export function steer(w: WalkerState, walk: boolean): WalkerState {
  // When to rest and to look at the owner is not its business here.
  const s: WalkerState = { ...w, untilRest: Infinity, untilGlance: Infinity };
  if (walk) return s.phase === 'looking' && s.duration === Infinity ? { ...s, duration: s.t } : s;
  s.stop = 'rest';
  if (s.phase === 'walking') return { ...s, phase: 'slowing', t: 0 };
  // At the point of slowing down that has the speed it has got up to.
  if (s.phase === 'starting') return { ...s, phase: 'slowing', t: TIMING.slow * (1 - Math.min(1, s.t / TIMING.start)) };
  if (s.phase === 'turning' || s.phase === 'standing') return { ...s, target: 0 };
  if (s.phase === 'looking') return s.facing === 0 ? { ...s, duration: Infinity } : { ...s, phase: 'turning', target: 0, t: 0 };
  return s;
}

/** Where it stands while it is carried and when it is put down. */
export const standAt = (w: WalkerState, x: number): WalkerState => ({
  ...w,
  x,
  facing: 0,
  target: 0,
  speed: 0,
  phase: 'looking',
  t: 0,
  duration: Infinity,
  stop: 'rest',
});

export function directDog(w: WalkerState, m: Mind): { heading: number; action: ActionName } {
  const there = isThere(w) && m.mood !== 'walking' && m.mood !== 'leaving';
  const angle = there ? (ANGLE[m.mood] ?? 0.3) * w.dir : 0;
  const eager = m.mood === 'happy' && !isWalking(w.phase);
  return { heading: w.facing * SIDE_HEADING + angle, action: isWalking(w.phase) ? 'walk' : there || eager ? actionOf(m) : 'idle' };
}

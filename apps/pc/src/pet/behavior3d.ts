/** What the 3D dog does for what the walker does. The walker stays in charge of where it is and when it turns. */
import type { ActionName } from '@tarry/pet/dog3d';
import type { WalkerPhase, WalkerState, WalkerTiming } from './walker';

/** A real turn takes steps, so it takes longer than the drawn one. */
export const TIMING: WalkerTiming = { turn: 1.5, slow: 0.65, start: 0.95 };
/** Heading of a dog that walks along the edge: a little toward the viewer, so that it shows its face. */
export const SIDE_HEADING = (76 * Math.PI) / 180;

export const isWalking = (phase: WalkerPhase) => phase === 'walking' || phase === 'slowing' || phase === 'starting';

/** What it does while it rests: for how long, and how far it is turned from facing the owner. */
export interface Rest {
  action: ActionName;
  seconds: number;
  angle: number;
}

const RESTS: (Rest & { weight: number })[] = [
  { action: 'idle', seconds: 4, angle: 0.3, weight: 2 },
  { action: 'sit', seconds: 8, angle: 0.45, weight: 4 },
  { action: 'lie', seconds: 10, angle: 0.8, weight: 2 },
  { action: 'happy', seconds: 3.5, angle: 0.35, weight: 2 },
  { action: 'beg', seconds: 5, angle: 0.4, weight: 2 },
  { action: 'bark', seconds: 3, angle: 0.5, weight: 1 },
  { action: 'sulk', seconds: 12, angle: 0.8, weight: 1 },
  { action: 'spin', seconds: 3.4, angle: 0, weight: 1 },
];

export function pickRest(rand: () => number): Rest {
  let at = rand() * RESTS.reduce((sum, { weight }) => sum + weight, 0);
  const found = RESTS.find(({ weight }) => (at -= weight) < 0) ?? RESTS[0]!;
  return { action: found.action, seconds: found.seconds, angle: rand() < 0.5 ? found.angle : -found.angle };
}

/** Seconds before the end of a rest in which it gets up, so that it does not turn away while it still sits. */
export const RISE_SECONDS = 0.8;

export function directDog(walker: WalkerState, rest: Rest | null): { heading: number; action: ActionName } {
  const resting = rest && walker.phase === 'looking' ? rest : null;
  const up = !resting || walker.duration - walker.t < RISE_SECONDS;
  return {
    heading: walker.facing * SIDE_HEADING + (resting?.angle ?? 0),
    action: isWalking(walker.phase) ? 'walk' : up ? 'idle' : resting.action,
  };
}

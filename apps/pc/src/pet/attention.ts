/**
 * What the dog looks at. It follows the pointer with its head, wherever that is on the screen. When nobody moves the
 * pointer, or it is far away, it looks at the owner in front of the screen, and now and then somewhere else.
 */
export type Gaze = 'pointer' | 'owner' | 'free';

export interface Attention {
  gaze: Gaze;
  /** Seconds until it changes its mind, when it does not follow the pointer. */
  left: number;
  walking: boolean;
  /** Seconds since the pointer moved. */
  still: number;
}

/** A pointer that has not moved for this long, in seconds, is not interesting any more. */
export const STILL_AFTER_SECONDS = 6;
/** How far it can be from the dog, in px. It has to go farther to be let go than it has to come to be seen. */
export const FAR = { enter: 1700, leave: 1900 };
const WALK = { owner: { min: 0.9, max: 1.6 }, free: { min: 3.5, max: 8 } };
const STAND = { owner: { min: 4, max: 9 }, free: { min: 1.5, max: 3.5 } };

export const startAttention = (): Attention => ({ gaze: 'free', left: 2, walking: true, still: Infinity });

/** `pointer` is how far the pointer is from the dog, in px, and if it moved on the screen; null if that is not known. */
export function stepAttention(
  s: Attention,
  dt: number,
  { walking, pointer }: { walking: boolean; pointer: { distance: number; moved: boolean } | null },
  rand: () => number,
): Attention {
  const still = pointer?.moved ? 0 : s.still + dt;
  const follows = s.gaze === 'pointer';
  if (pointer && still < STILL_AFTER_SECONDS && pointer.distance < (follows ? FAR.leave : FAR.enter)) return { gaze: 'pointer', left: 0, walking, still };
  const start = (gaze: 'owner' | 'free'): Attention => {
    const { min, max } = (walking ? WALK : STAND)[gaze];
    return { gaze, left: min + (max - min) * rand(), walking, still };
  };
  if (follows) return start('owner');
  // Coming to a stop it looks at the owner, and setting off it looks where it goes.
  if (walking !== s.walking) return start(walking ? 'free' : 'owner');
  const left = s.left - dt;
  return left > 0 ? { ...s, left, still } : start(s.gaze === 'owner' ? 'free' : 'owner');
}

/** A resting dog that looks at something too far round for its neck turns after it. */
export interface Turned {
  /** The heading it turned to, or null for the one it has by itself. */
  heading: number | null;
  /** Seconds the neck has been at its limit. */
  strained: number;
}
/** How far it turns its head before it would rather turn its body, in radians, and how long it puts up with more. */
export const NECK_EASY = 0.95;
export const TURN_AFTER_SECONDS = 0.7;

export const startTurned = (): Turned => ({ heading: null, strained: 0 });

/** `target` is the heading of what it looks at, or null. `own` is where it would face by itself. */
export function stepTurned(s: Turned, dt: number, target: number | null, own: number): Turned {
  if (target === null) return startTurned();
  if (Math.abs(target - (s.heading ?? own)) < NECK_EASY) return { ...s, strained: 0 };
  const strained = s.strained + dt;
  // Not all the way: the head does the rest, and the face stays in view.
  return strained < TURN_AFTER_SECONDS ? { ...s, strained } : { heading: 0.7 * target, strained: 0 };
}

/**
 * What the dog looks at: the pointer when it is near, else the owner in front of the screen. On a walk it minds
 * the way and only glances at the owner. When it stands it sometimes looks around, too.
 */
export type Gaze = 'pointer' | 'owner' | 'free';

export interface Attention {
  gaze: Gaze;
  /** Seconds until it changes its mind. */
  left: number;
  walking: boolean;
  /** Whether the pointer is near. It has to go farther away to be let go than it has to come to be seen. */
  near: boolean;
}

/** How near the pointer has to come, in px from the middle of the dog. */
export const NEAR = { enter: 190, leave: 250 };
const WALK = { owner: { min: 0.9, max: 1.6 }, free: { min: 3.5, max: 8 } };
const STAND = { owner: { min: 4, max: 9 }, free: { min: 1.5, max: 3.5 } };

export const startAttention = (): Attention => ({ gaze: 'free', left: 2, walking: true, near: false });

/** `pointer` is how far the pointer is from the dog, in px, or null if that is not known. */
export function stepAttention(
  s: Attention,
  dt: number,
  { walking, pointer }: { walking: boolean; pointer: number | null },
  rand: () => number,
): Attention {
  const near = pointer !== null && pointer < (s.near ? NEAR.leave : NEAR.enter);
  const times = walking ? WALK : STAND;
  const start = (gaze: 'owner' | 'free'): Attention => {
    const { min, max } = times[gaze];
    return { gaze, left: min + (max - min) * rand(), walking, near };
  };
  if (near) return { gaze: 'pointer', left: 0, walking, near };
  // Coming to a stop it looks at the owner, and setting off it looks where it goes.
  if (walking !== s.walking || s.gaze === 'pointer') return start(walking ? 'free' : 'owner');
  const left = s.left - dt;
  return left > 0 ? { ...s, left, near } : start(s.gaze === 'owner' ? 'free' : 'owner');
}

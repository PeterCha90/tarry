/** Where the pet is along the bottom of the screen and what it is doing. */
export interface WalkerState {
  /** Left edge of the drawn pet, in px from the left of the area. */
  x: number;
  dir: 1 | -1;
  mode: 'walk' | 'idle';
  /** Seconds left in this mode. */
  until: number;
}

/** Drawn width of a grown pet, in px: the size `WALK_SPEED` is for. */
export const ADULT_WIDTH = 170;
/** Walking speed of a grown pet, in px/s. A smaller pet is slower in proportion. */
export const WALK_SPEED = 40;

const WALK_SECONDS = { min: 4, max: 9 };
const IDLE_SECONDS = { min: 2, max: 5 };

const between = ({ min, max }: { min: number; max: number }, rand: () => number) => min + (max - min) * rand();

export function stepWalker(s: WalkerState, dt: number, area: { width: number }, petWidth: number, rand: () => number): WalkerState {
  if (dt <= 0) return s;
  const right = area.width - petWidth;
  if (right < 0) return { ...s, x: right / 2, mode: 'idle' };

  let { x, dir } = s;
  if (s.mode === 'walk') {
    x += dir * WALK_SPEED * (petWidth / ADULT_WIDTH) * dt;
    if (x >= right) dir = -1;
    else if (x <= 0) dir = 1;
  }
  x = Math.min(Math.max(x, 0), right);

  const until = s.until - dt;
  if (until > 0) return { ...s, x, dir, until };
  return s.mode === 'walk'
    ? { x, dir, mode: 'idle', until: between(IDLE_SECONDS, rand) }
    : { x, dir, mode: 'walk', until: between(WALK_SECONDS, rand) };
}

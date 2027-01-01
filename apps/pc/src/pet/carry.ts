/** When a click becomes a drag, how the dog flies, and where it was put. Lengths in px. No DOM here. */

/** The pointer has to go this far with the button down before a click becomes a drag. */
export const DRAG_AFTER = 5;
export const GRAVITY = 2400;
/** How it leaves a window: forward, and a little up first. */
export const HOP = { forward: 320, up: 380 };

export interface Point {
  x: number;
  y: number;
}
export interface Flight {
  /** In px per second, y down. */
  vx: number;
  vy: number;
}

export const isDrag = (from: Point, to: Point) => Math.hypot(to.x - from.x, to.y - from.y) > DRAG_AFTER;

/** One step through the air. */
export function fly(at: Point, { vx, vy }: Flight, dt: number): { at: Point; flight: Flight } {
  const next = vy + GRAVITY * dt;
  return { at: { x: at.x + vx * dt, y: at.y + ((vy + next) / 2) * dt }, flight: { vx, vy: next } };
}

export interface Place {
  /** Share of the way from left to right, so that it still fits another screen. */
  share: number;
  /** Height of its feet on the screen, if it was put on a window. */
  feetY: number | null;
}

export const writePlace = ({ share, feetY }: Place) => JSON.stringify({ share: Math.round(share * 1e4) / 1e4, feetY });

export function readPlace(saved: string | null): Place | null {
  let value: unknown;
  try {
    value = JSON.parse(saved ?? 'null');
  } catch {
    return null;
  }
  const { share, feetY } = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof Place, unknown>>;
  if (typeof share !== 'number' || !(share >= 0 && share <= 1)) return null;
  return { share, feetY: typeof feetY === 'number' ? feetY : null };
}

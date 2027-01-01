/** Carrying the dog with the pointer, letting it fall, and where it was put. Lengths in px. No DOM here. */

/** The pointer has to go this far with the button down before a click becomes a drag. */
export const DRAG_AFTER = 5;
const GRAVITY = 3200;

export interface Spot {
  /** Left edge of the dog in the work area. */
  x: number;
  /** How high it is over the ground. */
  lift: number;
}
export interface Area {
  width: number;
  height: number;
}

export const isDrag = (from: { x: number; y: number }, to: { x: number; y: number }) => Math.hypot(to.x - from.x, to.y - from.y) > DRAG_AFTER;

const within = (value: number, most: number) => Math.min(Math.max(value, 0), Math.max(most, 0));

/** Where the dog goes when the pointer that took it at `start` has moved by `by`. It stays inside the area. */
export const carryTo = (start: Spot, by: { x: number; y: number }, area: Area, size: number): Spot => ({
  x: within(start.x + by.x, area.width - size),
  lift: within(start.lift - by.y, area.height - size),
});

export function fall(lift: number, speed: number, dt: number): { lift: number; speed: number; landed: boolean } {
  const next = speed + GRAVITY * dt;
  const to = lift - ((speed + next) / 2) * dt;
  return to <= 0 ? { lift: 0, speed: 0, landed: true } : { lift: to, speed: next, landed: false };
}

/** Kept as a share of the way from left to right, so that it still fits another screen. */
export const writePlace = (x: number, room: number) => String(room > 0 ? Math.round((x / room) * 1e4) / 1e4 : 0);
export function readPlace(saved: string | null, room: number): number | null {
  const share = saved === null || saved.trim() === '' ? NaN : Number(saved);
  return Number.isFinite(share) && share >= 0 && share <= 1 ? share * Math.max(room, 0) : null;
}

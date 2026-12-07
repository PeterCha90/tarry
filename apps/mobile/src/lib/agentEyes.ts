/**
 * Pure maths for the floating agent avatar on mobile (pupils glance toward the last touch and
 * drift on an idle loop, blink, photo sway). No React Native imports so it is unit-testable.
 */
import { pupilOffset, type DogEye } from '@tarry/shared';

export interface Point {
  x: number;
  y: number;
}

/** One pupil inside a square picture of `size` px: top-left corner and diameter, in px. */
export function pupilFrame(eye: DogEye, size: number): { left: number; top: number; diameter: number } {
  const r = eye.r * size;
  return { left: eye.cx * size - r, top: eye.cy * size - r, diameter: r * 2 };
}

/** Pupil shift in px toward `target` (screen px); `null` = look straight ahead. */
export function gazeShiftPx(eyeCentre: Point, target: Point | null, eyeRadiusPx: number, maxShift = 0.45, nearPx = 120): Point {
  if (!target) return { x: 0, y: 0 };
  const o = pupilOffset(target.x - eyeCentre.x, target.y - eyeCentre.y, maxShift, nearPx);
  return { x: o.x * eyeRadiusPx, y: o.y * eyeRadiusPx };
}

/** A calm idle glance: both randoms in [0, 1]; result in eye radii, at most `maxShift` from centre. */
export function idleGlance(rx: number, ry: number, maxShift = 0.35): Point {
  const clamp = (v: number) => Math.min(Math.max(v, 0), 1);
  return { x: (clamp(rx) * 2 - 1) * maxShift, y: (clamp(ry) * 2 - 1) * maxShift * 0.6 };
}

/** Delay until the next blink, `rand` in [0, 1]. */
export function nextBlinkDelay(rand: number, minMs = 2600, maxMs = 6200): number {
  return minMs + Math.min(Math.max(rand, 0), 1) * (maxMs - minMs);
}

/** Whole-picture sway for uploaded photos: rotation in degrees from a phase in [0, 1). */
export function swayDegrees(phase: number, maxDeg = 2.5): number {
  return Math.sin(phase * Math.PI * 2) * maxDeg;
}

/** Tiny pub/sub holding the last touch position (screen px) so the avatar can look at it. */
export interface GazeSource {
  get(): Point | null;
  set(p: Point): void;
  subscribe(fn: (p: Point) => void): () => void;
}

export function createGazeSource(): GazeSource {
  let last: Point | null = null;
  const subs = new Set<(p: Point) => void>();
  return {
    get: () => last,
    set(p) {
      last = p;
      subs.forEach((fn) => fn(p));
    },
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
  };
}

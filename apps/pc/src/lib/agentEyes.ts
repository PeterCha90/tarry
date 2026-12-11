/**
 * Pure maths for the floating agent avatar (pupils that follow the pointer, blink, tilt).
 * No DOM here so it can be unit-tested; the component feeds it pixels and applies the result.
 */
import { pupilOffset, type DogEye } from '@tarry/shared';

export interface Point {
  x: number;
  y: number;
}

/** Where to draw one pupil inside the picture box, in percent of its width/height. `aspect` = width / height. */
export function pupilBox(eye: DogEye, aspect = 1): { left: number; top: number; width: number } {
  // `r` is a fraction of the width, `top` a fraction of the height, so the radius is rescaled by width/height.
  return {
    left: (eye.cx - eye.r) * 100,
    top: (eye.cy - eye.r * aspect) * 100,
    width: eye.r * 2 * 100,
  };
}

/**
 * Pupil shift in px for one eye. `eyeCentre` and `pointer` are in the same (screen) space,
 * `eyeRadiusPx` is the displayed eye radius. `pointer === null` means "look straight ahead".
 */
export function pupilShiftPx(eyeCentre: Point, pointer: Point | null, eyeRadiusPx: number, maxShift = 0.45, nearPx = 160): Point {
  if (!pointer) return { x: 0, y: 0 };
  const o = pupilOffset(pointer.x - eyeCentre.x, pointer.y - eyeCentre.y, maxShift, nearPx);
  return { x: o.x * eyeRadiusPx, y: o.y * eyeRadiusPx };
}

/** Frame-rate independent exponential smoothing; `tauMs <= 0` snaps to the target. */
export function easeToward(current: number, target: number, dtMs: number, tauMs = 90): number {
  if (tauMs <= 0) return target;
  const k = 1 - Math.exp(-Math.max(0, dtMs) / tauMs);
  const next = current + (target - current) * k;
  return Math.abs(target - next) < 0.01 ? target : next;
}

/** Pupil height scale during a blink: 1 -> `min` -> 1 over `durMs` (triangle). */
export function blinkScale(elapsedMs: number, durMs = 120, min = 0.1): number {
  if (elapsedMs <= 0 || elapsedMs >= durMs) return 1;
  const t = elapsedMs / durMs;
  const tri = t < 0.5 ? t * 2 : (1 - t) * 2;
  return 1 - (1 - min) * tri;
}

/** Delay until the next blink, `rand` in [0, 1]. */
export function nextBlinkDelay(rand: number, minMs = 2600, maxMs = 6200): number {
  return minMs + Math.min(Math.max(rand, 0), 1) * (maxMs - minMs);
}

/** Subtle whole-picture tilt toward the pointer (uploaded photos have no eye positions). */
export function tiltToward(centre: Point, pointer: Point | null, maxDeg = 7, maxPx = 4, reachPx = 400): { rotX: number; rotY: number; tx: number; ty: number } {
  if (!pointer) return { rotX: 0, rotY: 0, tx: 0, ty: 0 };
  const nx = Math.max(-1, Math.min(1, (pointer.x - centre.x) / reachPx));
  const ny = Math.max(-1, Math.min(1, (pointer.y - centre.y) / reachPx));
  return { rotX: -ny * maxDeg, rotY: nx * maxDeg, tx: nx * maxPx, ty: ny * maxPx };
}

/**
 * Turning the face. The portrait is one flat picture, so the head cannot really rotate: instead the middle of the
 * face (eyes, nose, mouth) is pushed toward the pointer and the push fades out toward the outline of the head. The
 * ears, the body and the background do not move, which reads as the head turning inside its silhouette.
 */

/** Where the face is, in fractions of the picture: centre of the push, how far it reaches, and where the chin ends. */
export interface FaceGeometry {
  cx: number;
  cy: number;
  r: number;
  neck: number;
}

/** The furthest any point of the face moves, in picture widths (at the centre of the face, pointer far away). */
export const FACE_MAX_SHIFT = 0.04;

/** Measured from the eyes, the only landmarks every preset has: the face is about as wide as 3.5 eye distances. */
export function faceGeometry(eyes: readonly [DogEye, DogEye]): FaceGeometry {
  const [l, r] = eyes;
  const d = r.cx - l.cx;
  const eyeY = (l.cy + r.cy) / 2;
  // centred a little under the eye line, so the muzzle leads the turn
  return { cx: (l.cx + r.cx) / 2, cy: eyeY + 0.2 * d, r: 1.75 * d, neck: eyeY + 0.95 * d };
}

/**
 * How much of the push a point gets: 1 at the centre of the face, 0 from the edge of the head outward and below the
 * chin. The shader in faceWarp.ts computes the same thing per pixel: keep the two in step.
 */
export function faceWeight(x: number, y: number, g: FaceGeometry): number {
  const px = x - g.cx;
  const py = (y - g.cy) * 1.05;
  const w = Math.max(0, 1 - (px * px + py * py) / (g.r * g.r));
  const k = Math.max(0, Math.min(1, (g.neck + 0.04 - y) / 0.16));
  return w * w * (k * k * (3 - 2 * k));
}

/** Which way to turn, each axis in [-1, 1] and never longer than 1: the pointer `reachPx` away is a full turn. */
export function lookDirection(centre: Point, pointer: Point | null, reachPx = 320): Point {
  if (!pointer) return { x: 0, y: 0 };
  const x = (pointer.x - centre.x) / reachPx;
  const y = (pointer.y - centre.y) / reachPx;
  const len = Math.hypot(x, y);
  return len > 1 ? { x: x / len, y: y / len } : { x, y };
}

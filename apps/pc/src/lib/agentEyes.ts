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

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * How far to move the shrunken floating avatar up so it sits in the middle of the chat header
 * (instead of over the messages). 0 when the header has no free room in the middle, e.g. a narrow
 * window where the title or the engine picker reaches the centre.
 */
export function headerLift(agent: Box, compactSize: number, head: Box, blockers: readonly Box[], gap = 12): number {
  const cx = agent.left + agent.width / 2;
  const half = compactSize / 2 + gap;
  if (blockers.some((b) => b.width > 0 && b.left < cx + half && b.left + b.width > cx - half)) return 0;
  return Math.round(head.top + head.height / 2 - (agent.top + compactSize / 2));
}

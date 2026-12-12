/**
 * Turning the agent's face toward the pointer.
 *
 * The portrait is one flat picture, so the head cannot really rotate. What a small rotation does to a picture is
 * shift every point sideways in proportion to how far it sticks out toward the viewer: the nose travels most, the
 * eyes less, the outline of the head not at all, and what sits behind the turning axis (upright ears) goes the other
 * way. `faceDepth` is that "how far it sticks out" for every point of a preset, and the picture is redrawn with each
 * point moved by `depth x shift` (see faceWarp.ts).
 *
 * The one rule that makes it read as a head and not as rubber: nose, mouth and chin are one stiff block (the
 * muzzle) that moves the full distance together. Pure maths, no DOM, so it can be unit-tested.
 */
import type { Point } from './agentEyes';

/** An ellipse in fractions of the picture: centre and radii. */
export type Ellipse = readonly [cx: number, cy: number, rx: number, ry: number];

/** Where the parts of one preset's face are, in fractions of the picture (read off the artwork). */
export interface FaceRig {
  /** The skull without the ears. */
  head: Ellipse;
  /** The muzzle as a box: centre line, top of the nose, bottom of the chin, half the width of the mouth area. */
  muzzle: readonly [cx: number, top: number, bottom: number, halfWidth: number];
  ears: readonly [Ellipse, Ellipse];
  /** Upright ears stand behind the head and swing against the turn; hanging ears barely move. */
  earsUp: boolean;
}

export const FACE_RIGS: Readonly<Record<string, FaceRig>> = {
  'dog-01': { head: [0.49, 0.42, 0.33, 0.25], muzzle: [0.5, 0.45, 0.6, 0.085], ears: [[0.27, 0.19, 0.09, 0.11], [0.7, 0.18, 0.09, 0.11]], earsUp: true },
  'dog-02': { head: [0.5, 0.36, 0.24, 0.26], muzzle: [0.497, 0.395, 0.585, 0.085], ears: [[0.21, 0.38, 0.09, 0.19], [0.78, 0.39, 0.09, 0.19]], earsUp: false },
  'dog-03': { head: [0.5, 0.39, 0.25, 0.28], muzzle: [0.503, 0.455, 0.62, 0.085], ears: [[0.22, 0.43, 0.09, 0.19], [0.79, 0.43, 0.09, 0.19]], earsUp: false },
  'dog-04': { head: [0.5, 0.4, 0.26, 0.28], muzzle: [0.5, 0.455, 0.625, 0.085], ears: [[0.15, 0.48, 0.08, 0.16], [0.81, 0.45, 0.08, 0.17]], earsUp: false },
  'dog-05': { head: [0.5, 0.42, 0.27, 0.22], muzzle: [0.508, 0.475, 0.59, 0.085], ears: [[0.33, 0.17, 0.08, 0.12], [0.67, 0.17, 0.08, 0.12]], earsUp: true },
  'dog-06': { head: [0.5, 0.4, 0.24, 0.27], muzzle: [0.5, 0.465, 0.61, 0.085], ears: [[0.17, 0.47, 0.11, 0.17], [0.83, 0.47, 0.11, 0.17]], earsUp: false },
  'dog-07': { head: [0.5, 0.44, 0.27, 0.22], muzzle: [0.503, 0.455, 0.605, 0.085], ears: [[0.27, 0.22, 0.1, 0.15], [0.72, 0.21, 0.1, 0.15]], earsUp: true },
  'dog-08': { head: [0.5, 0.39, 0.25, 0.28], muzzle: [0.508, 0.43, 0.6, 0.085], ears: [[0.23, 0.46, 0.1, 0.21], [0.77, 0.46, 0.1, 0.21]], earsUp: false },
  'dog-09': { head: [0.49, 0.4, 0.27, 0.24], muzzle: [0.497, 0.465, 0.6, 0.085], ears: [[0.21, 0.26, 0.09, 0.1], [0.77, 0.25, 0.09, 0.1]], earsUp: false },
  'dog-10': { head: [0.5, 0.42, 0.24, 0.27], muzzle: [0.505, 0.485, 0.645, 0.085], ears: [[0.15, 0.5, 0.09, 0.24], [0.82, 0.5, 0.11, 0.24]], earsUp: false },
  // same drawing as dog-03 in another coat
  'dog-11': { head: [0.5, 0.39, 0.25, 0.28], muzzle: [0.503, 0.455, 0.62, 0.085], ears: [[0.22, 0.43, 0.09, 0.19], [0.79, 0.43, 0.09, 0.19]], earsUp: false },
};

/** The furthest the muzzle travels sideways, in picture widths (4 px on the 76 px avatar). */
export const FACE_MAX_SHIFT = 0.052;
/** A head nods less than it turns: up and down travel is this share of the sideways travel. */
export const FACE_VERTICAL = 0.75;

/** Depth of the middle of the skull, with the muzzle at 1. */
const DOME = 0.68;
/** How far the muzzle's push fades out above it, beside it and below it, in picture widths. */
const FADE_UP = 0.055;
const FADE_SIDE = 0.15;
const FADE_DOWN = 0.15;
const EAR_UP = -0.22;
const EAR_HANGING = -0.06;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v: number): number => {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
};

/**
 * How far the point (x, y) sticks out, from -1 to 1: 1 on the muzzle, about 0.6 at the eyes, 0 from the outline of
 * the head outward, below 0 on the ears. The fades are wide on purpose: a steep one folds the picture over itself.
 */
export function faceDepth(x: number, y: number, rig: FaceRig): number {
  const [hx, hy, hrx, hry] = rig.head;
  const dome = DOME * clamp01(1 - ((x - hx) / hrx) ** 2 - ((y - hy) / hry) ** 2);
  const [mx, top, bottom, half] = rig.muzzle;
  const qx = Math.max(Math.abs(x - mx) - half, 0) / FADE_SIDE;
  const qy = y < top ? (top - y) / FADE_UP : Math.max(y - bottom, 0) / FADE_DOWN;
  let depth = dome + (1 - dome) * smooth(1 - Math.hypot(qx, qy));
  const ear = rig.earsUp ? EAR_UP : EAR_HANGING;
  for (const [ex, ey, erx, ery] of rig.ears) {
    const inside = clamp01(1 - ((x - ex) / erx) ** 2 - ((y - ey) / ery) ** 2);
    // only where the head itself is not in front
    depth += ear * smooth(inside * 1.2) * (1 - clamp01(depth / 0.35));
  }
  return depth;
}

/**
 * The depth of the whole picture as `side x side` bytes, top row first, for the drawing code to look up.
 * A byte `b` stands for depth `(b - 128) / 127`, so a depth of 0 is stored exactly.
 */
export function bakeFaceDepth(rig: FaceRig, side = 128): Uint8Array {
  const out = new Uint8Array(side * side);
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      out[j * side + i] = Math.round(faceDepth((i + 0.5) / side, (j + 0.5) / side, rig) * 127) + 128;
    }
  }
  return out;
}

/**
 * Where a point of the still picture ends up once the face is shifted by (sx, sy) picture widths. The picture is
 * drawn by looking backward (each drawn point fetches the still point `depth x shift` behind it), so going forward
 * means solving for the drawn point; a few rounds settle it because the fades are gentle.
 */
export function movedPoint(x: number, y: number, sx: number, sy: number, rig: FaceRig): Point {
  let qx = x;
  let qy = y;
  for (let i = 0; i < 5; i++) {
    const d = faceDepth(qx, qy, rig);
    qx = x + sx * d;
    qy = y + sy * d;
  }
  return { x: qx, y: qy };
}

/**
 * Which way the head turns, never longer than 1. It eases in: a pointer right beside the face barely turns it (the
 * eyes do that work) and the turn levels off with distance; the pointer `reachPx` away gives about 70% of a full turn.
 */
export function headDirection(centre: Point, pointer: Point | null, reachPx = 240): Point {
  if (!pointer) return { x: 0, y: 0 };
  const x = (pointer.x - centre.x) / reachPx;
  const y = (pointer.y - centre.y) / reachPx;
  const k = 1 / Math.sqrt(1 + x * x + y * y);
  return { x: x * k, y: y * k };
}

export interface Spring {
  x: number;
  v: number;
}

/**
 * One step of a damped spring toward `target`, frame-rate independent. The defaults make the head arrive about a
 * fifth of a second behind the eyes and settle with the faintest overshoot, like something with weight.
 * Returns true once it has come to rest on the target.
 */
export function stepSpring(s: Spring, target: number, dtMs: number, omega = 9, damping = 0.75): boolean {
  let left = Math.max(0, dtMs) / 1000;
  while (left > 0) {
    const h = Math.min(left, 0.008);
    s.v += (omega * omega * (target - s.x) - 2 * damping * omega * s.v) * h;
    s.x += s.v * h;
    left -= h;
  }
  if (Math.abs(target - s.x) < 0.002 && Math.abs(s.v) < 0.02) {
    s.x = target;
    s.v = 0;
    return true;
  }
  return false;
}

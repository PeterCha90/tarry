/** A flick of a finger or a mouse, as a throw in the world. */
import { clamp } from '../gait.js';
import type { Point } from './common.js';

export interface FlingView {
  /** How many points on screen one unit of the world is, as far away as the dog. */
  pointsPerUnit: number;
  /** The axis of the world that goes away from the viewer. `-z` without it. */
  depth?: '-z' | '+z' | '-x' | '+x';
}

/**
 * Units per second thrown, per unit per second flicked, each way, and what is the least and the most. An upward flick
 * goes away and up.
 */
export const FLING = {
  away: { share: 0.5, least: 1.5, most: 7 },
  up: { share: 0.3, least: 1.5, most: 4.5 },
  side: { share: 0.4, most: 3.5 },
};

/**
 * `fling` is the velocity of the gesture on screen in points per second, x to the right and y DOWN, as touch and
 * pointer events have it. A downward or a level flick is a weak toss a short way.
 */
export function flingThrow(fling: { x: number; y: number }, { pointsPerUnit, depth = '-z' }: FlingView): Point {
  const unit = pointsPerUnit > 0 ? pointsPerUnit : 1;
  const x = Number.isFinite(fling.x) ? fling.x / unit : 0;
  const forward = Number.isFinite(fling.y) ? Math.max(0, -fling.y / unit) : 0;
  const { away, up, side } = FLING;
  const far = clamp(away.share * forward, away.least, away.most);
  const aside = clamp(side.share * x, -side.most, side.most);
  const high = clamp(up.share * forward, up.least, up.most);
  const sign = depth.startsWith('-') ? -1 : 1;
  // The viewer's right: +x looking down -z.
  const world = depth.endsWith('z') ? { x: -sign * aside, z: sign * far } : { x: sign * far, z: sign * aside };
  return { x: world.x + 0, y: high, z: world.z + 0 };
}

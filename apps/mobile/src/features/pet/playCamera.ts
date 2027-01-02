/**
 * The camera of play mode: it looks down into a field, so that a thrown thing gets smaller and higher. At `k` 0 it
 * is the host's own camera, drawn in the lower part of a taller picture, so that going into play mode and back
 * shows no jump.
 */
import * as THREE from 'three';
import { STRIP } from './dogStage';

/**
 * In points: the standing dog's height at the walk's line (as in the strip, so that it keeps its size and place
 * across), the focal length as a share of the view's height, the height of the walk's line above the lower edge as a
 * share of it, and how high above the lower edge the boomerang waits.
 */
const LENS = { dog: STRIP.dog, focal: 0.95, ground: 0.3, rest: 45 };
const DOWN = THREE.MathUtils.degToRad(22);
/** The dog needs about half its length beyond where the boomerang lands, and a little air. */
const MARGIN = 1.8;

interface Size {
  height: number;
}

export interface PlayField {
  /** Points a world unit takes at the walk's line (z = 0). */
  pointsPerUnit: number;
  /** Where the boomerang waits and is brought back to, toward the viewer. */
  restZ: number;
  /** Where a throw may land. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/** What the camera of play mode shows of the world, in a view of this many points. */
export function playField(size: Size, width: number, height: number): PlayField {
  const pointsPerUnit = LENS.dog / size.height;
  const focal = LENS.focal * height;
  const distance = focal / pointsPerUnit;
  const eye = distance * Math.sin(DOWN);
  const back = distance * Math.cos(DOWN);
  // the ground line that is drawn `rest` points above the lower edge
  const restZ = back - eye / Math.tan(DOWN + Math.atan((LENS.ground * height - LENS.rest) / focal));
  const aside = Math.max(1, width / 2 / pointsPerUnit - MARGIN);
  return { pointsPerUnit, restZ, bounds: { minX: -aside, maxX: aside, minZ: -9, maxZ: -1 } };
}

const smooth = (k: number) => k * k * (3 - 2 * k);
const forward = new THREE.Vector3();

/**
 * Sets `view` for a picture of `width` x `height` points: `base` drawn in its lower `baseHeight` points at `k` 0,
 * the play camera at `k` 1.
 */
export function framePlay(
  view: THREE.PerspectiveCamera,
  base: THREE.PerspectiveCamera,
  baseHeight: number,
  size: Size,
  width: number,
  height: number,
  k: number,
) {
  const t = smooth(Math.min(1, Math.max(0, k)));
  const mix = (a: number, b: number) => a + (b - a) * t;
  base.getWorldDirection(forward);
  const focal0 = baseHeight / 2 / Math.tan(THREE.MathUtils.degToRad(base.fov) / 2);
  const focal1 = LENS.focal * height;
  const distance = focal1 / (LENS.dog / size.height);
  const focal = focal0 * (focal1 / focal0) ** t;
  const down = mix(Math.asin(-forward.y), DOWN);
  // round the dog's place, as far as keeps the dog its size all the way: focal length and distance change together
  const distance0 = Math.hypot(base.position.y, base.position.z);
  const far = focal * mix(distance0 / focal0, distance / focal1);
  const over = mix(Math.atan2(base.position.y, base.position.z), DOWN);
  view.position.set(mix(base.position.x, 0), far * Math.sin(over), far * Math.cos(over));
  view.rotation.set(-down, 0, 0);
  // where the middle of the lens is drawn, from the top
  const centre = mix(height - baseHeight / 2, height * (1 - LENS.ground));
  view.fov = THREE.MathUtils.radToDeg(2 * Math.atan(height / 2 / focal));
  view.aspect = width / height;
  view.near = 0.5;
  view.far = 200;
  view.setViewOffset(width, height, 0, height / 2 - centre, width, height);
  view.updateMatrixWorld(true);
}

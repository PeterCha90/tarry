import * as THREE from 'three';
import { createStage, createStripStage, STRIP } from './dogStage';
import { framePlay, playField } from './playCamera';

const size = { length: 2.4, height: 1.8 };
const onScreen = (camera: THREE.Camera, width: number, height: number, x: number, y: number, z: number) => {
  camera.updateMatrixWorld(true);
  const at = new THREE.Vector3(x, y, z).project(camera);
  return { x: ((at.x + 1) / 2) * width, up: ((at.y + 1) / 2) * height };
};
const POINTS = [[0, 0, 0], [2, 1.8, 0], [-1, 0.5, 2]] as const;

test.each([
  ['strip', createStripStage, 400, STRIP.height, 380],
  ['room', createStage, 370, 340, 340],
] as const)('play mode begins exactly where the %s camera stands', (_, stage, width, baseHeight, height) => {
  const { camera } = stage(new THREE.Group(), size, width / baseHeight);
  const view = camera.clone();
  framePlay(view, camera, baseHeight, size, width, height, 0);
  for (const [x, y, z] of POINTS) {
    const before = onScreen(camera, width, baseHeight, x, y, z);
    const after = onScreen(view, width, height, x, y, z);
    expect(after.x).toBeCloseTo(before.x, 3);
    expect(after.up).toBeCloseTo(before.up, 3);
  }
});

test('on the way into play mode the dog keeps its size and rises without turning back', () => {
  const [width, height] = [400, 380];
  const { camera } = createStripStage(new THREE.Group(), size, width / STRIP.height);
  const view = camera.clone();
  let last = 0;
  for (let k = 0; k <= 1.001; k += 0.1) {
    framePlay(view, camera, STRIP.height, size, width, height, k);
    const at = (x: number) => onScreen(view, width, height, x, 0, 0);
    expect((at(1).x - at(0).x) / playField(size, width, height).pointsPerUnit).toBeCloseTo(1, 1);
    expect(at(0).up).toBeGreaterThanOrEqual(last);
    last = at(0).up;
  }
});

test('in play mode the dog keeps its size and place across, and what is thrown gets smaller and higher', () => {
  const [width, height] = [400, 380];
  const { camera } = createStripStage(new THREE.Group(), size, width / STRIP.height);
  const view = camera.clone();
  framePlay(view, camera, STRIP.height, size, width, height, 1);
  const at = (x: number, y: number, z: number) => onScreen(view, width, height, x, y, z);
  const { pointsPerUnit, restZ, bounds } = playField(size, width, height);
  expect(at(1, 0, 0).x - at(0, 0, 0).x).toBeCloseTo(pointsPerUnit, 0);
  // the boomerang waits near the lower edge, and the far end of the field is higher and half the size
  expect(at(0, 0, restZ).up).toBeCloseTo(45, 0);
  expect(at(0, 0, bounds.minZ).up).toBeGreaterThan(at(0, 0, 0).up);
  expect(at(1, 0, bounds.minZ).x - at(0, 0, bounds.minZ).x).toBeLessThan(0.65 * pointsPerUnit);
  // every landing place is in the picture
  for (const x of [bounds.minX, bounds.maxX]) {
    for (const z of [bounds.minZ, bounds.maxZ]) {
      expect(at(x, 0, z).x).toBeGreaterThan(0);
      expect(at(x, 0, z).x).toBeLessThan(width);
    }
  }
});

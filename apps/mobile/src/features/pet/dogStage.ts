/** The three.js side of the 3D puppy: renderer on an expo-gl context, camera, light and framing. */
import type { ExpoWebGLRenderingContext } from 'expo-gl';
import * as THREE from 'three';

/** Camera angle from the dog's nose toward its left side, and above level. */
export const CAMERA_YAW = THREE.MathUtils.degToRad(35);
const CAMERA_PITCH = THREE.MathUtils.degToRad(14);
const FOV = 25;

// expo-gl has these; it logs a line for any other, and three sets the others on every texture upload (each frame for
// the bone texture)
const STORE_PARAMETERS = new Set([0x9240 /* UNPACK_FLIP_Y_WEBGL */, 0x0cf5 /* UNPACK_ALIGNMENT */]);

export function createRenderer(gl: ExpoWebGLRenderingContext): THREE.WebGLRenderer {
  const pixelStorei = gl.pixelStorei.bind(gl);
  gl.pixelStorei = (name: number, value: number | boolean) => {
    if (STORE_PARAMETERS.has(name)) pixelStorei(name, value as number);
  };
  const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
  // three asks a canvas for its size and listens for a lost context; React Native has no canvas
  const canvas = { width, height, style: {}, addEventListener: () => undefined, removeEventListener: () => undefined };
  const renderer = new THREE.WebGLRenderer({
    canvas: canvas as unknown as HTMLCanvasElement,
    context: gl as unknown as WebGL2RenderingContext,
  });
  renderer.setSize(width, height, false);
  renderer.setClearColor(0x000000, 0);
  return renderer;
}

/** A scene holding the dog on a turntable, seen from a little above and in front-side, in soft light. */
export function createStage(model: THREE.Object3D, aspect: number) {
  const scene = new THREE.Scene();
  const turntable = new THREE.Group();
  turntable.add(model);
  scene.add(turntable);

  // turn about the middle of the dog, and stand far enough that it fits from any side
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  model.position.sub(box.getCenter(new THREE.Vector3()));
  const radius = Math.hypot(size.x, size.y, size.z) / 2;
  const distance = (radius * 0.92) / Math.sin(THREE.MathUtils.degToRad(FOV) / 2) / Math.min(1, aspect);
  const camera = new THREE.PerspectiveCamera(FOV, aspect, distance - radius * 2, distance + radius * 2);
  camera.position.set(
    Math.sin(CAMERA_YAW) * Math.cos(CAMERA_PITCH),
    Math.sin(CAMERA_PITCH),
    Math.cos(CAMERA_YAW) * Math.cos(CAMERA_PITCH),
  );
  camera.position.multiplyScalar(distance);
  camera.lookAt(0, 0, 0);

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb59a7c, 2.4));
  const sun = new THREE.DirectionalLight(0xfff1dd, 1.4);
  sun.position.set(1, 2, 2);
  scene.add(sun);
  return { scene, turntable, camera };
}

/** Frees what the dog holds on the GL side. */
export function disposeModel(model: THREE.Object3D) {
  model.traverse((node) => {
    const mesh = node as Partial<THREE.SkinnedMesh>;
    mesh.geometry?.dispose();
    mesh.skeleton?.dispose();
    for (const material of [mesh.material ?? []].flat()) {
      (material as THREE.MeshStandardMaterial).map?.dispose();
      material.dispose();
    }
  });
}

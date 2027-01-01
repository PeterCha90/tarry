/** The three.js side of the 3D puppy: renderer on an expo-gl context, camera, light and framing. */
import type { ExpoWebGLRenderingContext } from 'expo-gl';
import * as THREE from 'three';

/** A long lens and a little from above, as the desktop looks at the dog. */
const FOV = 16;
const DOWN = THREE.MathUtils.degToRad(11);
/** Width of the picture in body lengths: room to walk from side to side. */
const ROOM = 1.7;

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

/**
 * A scene with the dog standing in the middle of it, and the camera that sees it. `size` is the dog's own
 * (`Dog3D.size`), `aspect` the picture's width over its height. No lights: both looks are unlit.
 */
export function createStage(dog: THREE.Object3D, size: { length: number; height: number }, aspect: number) {
  const scene = new THREE.Scene();
  scene.add(dog);
  const width = ROOM * size.length;
  const middle = 0.5 * size.height;
  const distance = width / 2 / Math.tan(THREE.MathUtils.degToRad(FOV) / 2) / Math.min(1, aspect);
  const camera = new THREE.PerspectiveCamera(FOV, aspect, distance / 3, distance * 2);
  camera.position.set(0, middle + distance * Math.sin(DOWN), distance * Math.cos(DOWN));
  camera.lookAt(0, middle, 0);
  // how far to either side the middle of the dog may walk and still be whole in the picture
  return { scene, camera, reach: (width - size.length) / 2 };
}

/** Frees what the dog holds on the GL side. */
export function disposeModel(model: THREE.Object3D) {
  model.traverse((node) => {
    const mesh = node as Partial<THREE.SkinnedMesh>;
    mesh.geometry?.dispose();
    mesh.skeleton?.dispose();
    for (const material of [mesh.material ?? []].flat()) {
      (material as THREE.MeshStandardMaterial).map?.dispose();
      // the loose curls keep their picture in a uniform
      for (const { value } of Object.values((material as Partial<THREE.ShaderMaterial>).uniforms ?? {})) {
        if ((value as Partial<THREE.Texture> | null)?.isTexture) (value as THREE.Texture).dispose();
      }
      material.dispose();
    }
  });
}

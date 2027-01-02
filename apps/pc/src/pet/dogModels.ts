import { Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import { applyDogLook, applyFlatLook, type Pixels } from '@tarry/pet/dog3d';
import v1Url from '@tarry/pet/assets/3d/dog.glb?url';
import v2Url from '@tarry/pet/assets/3d/dog-v2.glb?url';

export type DogModel = 'v1' | 'v2';

/** The pixels of the dog's texture, which the loose curls are coloured from. Needs a canvas, so it is not in the core. */
function readTexture(scene: Object3D): Pixels | undefined {
  let image: CanvasImageSource | undefined;
  scene.traverse((object) => {
    if (object instanceof Mesh) image ??= (object.material as MeshStandardMaterial).map?.image as CanvasImageSource | undefined;
  });
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!image || !context) return undefined;
  context.drawImage(image, 0, 0, size, size);
  return context.getImageData(0, 0, size, size);
}

/** The first model is kept as it was, to compare the two. */
export const DOG_MODELS: Record<DogModel, { url: string; applyLook(scene: Object3D): void }> = {
  v1: { url: v1Url, applyLook: applyFlatLook },
  v2: { url: v2Url, applyLook: (scene) => applyDogLook(scene, readTexture(scene)) },
};

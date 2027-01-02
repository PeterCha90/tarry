import { Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import { applyDogLook, type Pixels } from '@tarry/pet/dog3d';
import url from '@tarry/pet/assets/3d/dog-v2.glb?url';

/** The one model an app carries. */
export const DOG_URL: string = url;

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

/** Gives the loaded model the look of the dog. */
export function dressDogLook(scene: Object3D): void {
  applyDogLook(scene, readTexture(scene));
}

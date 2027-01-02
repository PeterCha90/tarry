import { Mesh, type Material, type Object3D } from 'three';

export { createBoomerangMesh, type BoomerangMesh } from './boomerang.js';
export { createTreatMesh } from './treat.js';

/** Frees what a prop holds on the GL side. */
export function disposeProp(object: Object3D): void {
  object.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    node.geometry.dispose();
    (node.material as Material).dispose();
  });
}

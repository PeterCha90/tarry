import { Mesh, type Material, type MeshStandardMaterial, type Object3D } from 'three';
import { MeshBasicMaterial } from 'three';

/**
 * Everything about how the dog's surface is drawn, in one place. The texture is painted with its own light, so it
 * is shown as it is, without lights in the scene.
 */
export function applyDogLook(scene: Object3D): void {
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const old = object.material as Material as MeshStandardMaterial;
    object.material = new MeshBasicMaterial({ map: old.map, side: old.side });
    old.dispose();
    // Its bounds are those of the rest pose.
    object.frustumCulled = false;
  });
}

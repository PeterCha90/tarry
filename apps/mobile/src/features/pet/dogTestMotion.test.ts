import * as THREE from 'three';
import { dogTestMotion } from './dogTestMotion';

const NAMES = ['Bone_003', 'Bone_004', 'Bone_005', 'Bone_006', 'Bone_007', 'Bone_008', 'neck', 'Head'];

function rig() {
  const model = new THREE.Group();
  const bones = NAMES.map((name) => {
    const holder = new THREE.Bone();
    // bones of the real model point every which way
    holder.rotation.set(0.7, -1.1, 0.4);
    const bone = new THREE.Bone();
    bone.name = name;
    holder.add(bone);
    model.add(holder);
    return bone;
  });
  const turntable = new THREE.Group();
  turntable.add(model);
  return { model, turntable, head: bones[7]! };
}

/** Where a bone's own forward has gone, seen from the dog. */
const facing = (bone: THREE.Object3D, model: THREE.Object3D) => {
  model.updateWorldMatrix(true, true);
  const rest = bone.parent!.quaternion;
  const inModel = rest.clone().multiply(bone.quaternion).multiply(rest.clone().invert());
  return new THREE.Vector3(0, 0, 1).applyQuaternion(inModel);
};

test("turns the head about the dog's up axis toward the camera, and the dog slowly", () => {
  const { model, turntable, head } = rig();
  const motion = dogTestMotion(model, turntable, THREE.MathUtils.degToRad(40));
  motion(0);
  const forward = facing(head, model);
  expect(forward.y).toBeCloseTo(0);
  expect(Math.atan2(forward.x, forward.z)).toBeCloseTo(THREE.MathUtils.degToRad(40 * 0.55));
  motion(2);
  expect(turntable.rotation.y).toBeCloseTo(THREE.MathUtils.degToRad(40));
  // the dog now faces the camera, so the head looks straight on
  expect(facing(head, model).z).toBeCloseTo(1);
});

test('names the bone a model lacks', () => {
  expect(() => dogTestMotion(new THREE.Group(), new THREE.Group(), 0)).toThrow('Bone_003');
});

/**
 * Stand-in motion that shows the skeleton works: the tail wags, the head turns to the camera and the whole dog turns
 * slowly. The shared motion code (`@tarry/pet` dog3d) replaces this; a walk does not belong here.
 */
import * as THREE from 'three';

/** Poses the dog for `seconds` since it appeared. */
export type DogMotion = (seconds: number) => void;

const TAIL = ['Bone_003', 'Bone_004', 'Bone_005', 'Bone_006', 'Bone_007', 'Bone_008'];
const UP = new THREE.Vector3(0, 1, 0);
const TURN_PER_SECOND = THREE.MathUtils.degToRad(20);
const HEAD_LIMIT = THREE.MathUtils.degToRad(75);

/**
 * `model` is the loaded scene, `turntable` the group that holds it (rotated about y) and `cameraYaw` the camera's
 * angle around the dog, from its nose toward its left side.
 */
export function dogTestMotion(model: THREE.Object3D, turntable: THREE.Object3D, cameraYaw: number): DogMotion {
  model.updateMatrixWorld(true);
  const modelInverse = model.getWorldQuaternion(new THREE.Quaternion()).invert();

  /** Turns a bone about the dog's own up axis, whatever way the bone's local axes point. */
  const yawer = (name: string) => {
    const bone = model.getObjectByName(name);
    if (!bone) throw new Error(`the model has no bone "${name}"`);
    const rest = bone.quaternion.clone();
    const parent = modelInverse.clone().multiply(bone.parent!.getWorldQuaternion(new THREE.Quaternion()));
    const axis = UP.clone().applyQuaternion(parent.invert());
    const turn = new THREE.Quaternion();
    return (angle: number) => void bone.quaternion.copy(turn.setFromAxisAngle(axis, angle).multiply(rest));
  };
  const tail = TAIL.map(yawer);
  const neck = yawer('neck');
  const head = yawer('Head');

  return (seconds) => {
    const yaw = seconds * TURN_PER_SECOND;
    turntable.rotation.y = yaw;
    tail.forEach((turn, i) => turn(Math.sin(seconds * 9 - i * 0.6) * 0.22));
    // where the camera is as seen by the turned dog, between -180 and 180 degrees
    const toCamera = Math.atan2(Math.sin(cameraYaw - yaw), Math.cos(cameraYaw - yaw));
    // fades out behind the dog, where looking back over either shoulder would otherwise snap from one to the other
    const reach = THREE.MathUtils.clamp((Math.PI - Math.abs(toCamera)) / (Math.PI / 3), 0, 1);
    const look = THREE.MathUtils.clamp(toCamera, -HEAD_LIMIT, HEAD_LIMIT) * reach;
    neck(look * 0.45);
    head(look * 0.55);
  };
}

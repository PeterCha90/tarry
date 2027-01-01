/**
 * The only file that knows what the model calls its bones and how it is laid out. A model with other bone names
 * needs an edit here and nowhere else. The model faces +Z, its left is +X and the ground is y = 0.
 */
import { Quaternion, Vector3, type Object3D } from 'three';

/** `trunk` is the root of the skeleton. It sits in the middle of the body and carries the hind legs and the tail. */
export const BONES = {
  trunk: 'Hips',
  spine: 'Spine02',
  chest: 'Spine',
  neck: 'neck',
  head: 'Head',
  // From the top down. Which joint is the elbow and which the wrist differs between models: see `build.ts`.
  frontLeft: ['LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand'],
  frontRight: ['RightShoulder', 'RightArm', 'RightForeArm', 'RightHand'],
  hindLeft: ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase'],
  hindRight: ['RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'],
  // From the root of the tail to its tip.
  tail: ['Bone_008', 'Bone_007', 'Bone_006', 'Bone_005', 'Bone_004', 'Bone_003'],
} as const;

export const LEGS = ['hindLeft', 'frontLeft', 'hindRight', 'frontRight'] as const;
export type LegName = (typeof LEGS)[number];
export const isFront = (leg: LegName) => leg.startsWith('front');
/** 1 on the dog's left, which is +X, and -1 on its right. */
export const sideOf = (leg: LegName) => (leg.endsWith('Left') ? 1 : -1);

export interface RigBone {
  object: Object3D;
  parent: RigBone | null;
  /** In the model's space, standing as it was modelled. */
  restPosition: Vector3;
  restRotation: Quaternion;
  /** The same for this frame. `turn` is how far the bone has turned from its rest, in model axes. */
  position: Vector3;
  turn: Quaternion;
}

export interface Rig {
  trunk: RigBone;
  spine: RigBone;
  chest: RigBone;
  neck: RigBone;
  head: RigBone;
  legs: Record<LegName, [RigBone, RigBone, RigBone, RigBone]>;
  tail: RigBone[];
}

/** Finds the bones in a loaded scene. Call it before anything has moved them. */
export function readRig(scene: Object3D): Rig {
  scene.updateMatrixWorld(true);
  const toScene = scene.matrixWorld.clone().invert();
  const sceneTurn = scene.getWorldQuaternion(new Quaternion()).invert();
  const bone = (name: string, parent: RigBone | null): RigBone => {
    const object = scene.getObjectByName(name);
    if (!object) throw new Error(`the dog model has no bone "${name}"`);
    if (parent && object.parent !== parent.object) throw new Error(`bone "${name}" is not a child of "${parent.object.name}"`);
    const restPosition = object.getWorldPosition(new Vector3()).applyMatrix4(toScene);
    const restRotation = object.getWorldQuaternion(new Quaternion()).premultiply(sceneTurn);
    return { object, parent, restPosition, restRotation, position: restPosition.clone(), turn: new Quaternion() };
  };
  const chain = (names: readonly string[], top: RigBone) => {
    const bones: RigBone[] = [];
    for (const name of names) bones.push(bone(name, bones.at(-1) ?? top));
    return bones;
  };
  const trunk = bone(BONES.trunk, null);
  const spine = bone(BONES.spine, trunk);
  const chest = bone(BONES.chest, spine);
  const neck = bone(BONES.neck, chest);
  const head = bone(BONES.head, neck);
  const leg = (name: LegName) => chain(BONES[name], isFront(name) ? chest : trunk) as [RigBone, RigBone, RigBone, RigBone];
  return {
    trunk,
    spine,
    chest,
    neck,
    head,
    legs: { hindLeft: leg('hindLeft'), frontLeft: leg('frontLeft'), hindRight: leg('hindRight'), frontRight: leg('frontRight') },
    tail: chain(BONES.tail, trunk),
  };
}

/** Puts a bone where its parent carries it. Parents first. */
export function carry(bone: RigBone): void {
  if (!bone.parent) return;
  bone.position
    .copy(bone.restPosition)
    .sub(bone.parent.restPosition)
    .applyQuaternion(bone.parent.turn)
    .add(bone.parent.position);
}

const parentRest = new Quaternion();
const parentTurn = new Quaternion();

/** Hands `turn` (and, for the root and for bones that were shifted, `position`) to the three.js bone. */
export function writeBone(bone: RigBone, restLocal: { turn: Quaternion }, withPosition = false): void {
  const { object, parent } = bone;
  if (parent) {
    parentRest.copy(parent.restRotation);
    parentTurn.copy(parent.turn);
  } else {
    // The armature above the root bone never moves.
    parentRest.copy(bone.restRotation).multiply(object.quaternion.copy(restLocal.turn).invert());
    parentTurn.identity();
  }
  // world = turn * rest, so local = (parentTurn * parentRest)^-1 * turn * rest
  parentTurn.multiply(parentRest).invert();
  object.quaternion.copy(parentTurn).multiply(bone.turn).multiply(bone.restRotation);
  if (withPosition) {
    const from = parent ? parent.position : null;
    object.position.copy(bone.position);
    if (from) object.position.sub(from);
    object.position.applyQuaternion(parentTurn);
  }
}

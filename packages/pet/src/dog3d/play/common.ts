import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Dog3D } from '../dog3d.js';

/** A point in the world of the host: the axes `dog.root` stands in, y up. */
export interface Point {
  x: number;
  y: number;
  z: number;
}

/** No step of a sequence is longer than this, so that it runs the same on a slow screen. */
const STEP = 1 / 60;
/** As `dog.update`: after a long gap nothing leaps. */
const LONGEST = 0.1;

export function inSteps(dtSeconds: number, step: (dt: number) => void): void {
  const dt = Math.min(LONGEST, Math.max(0, dtSeconds || 0));
  const count = Math.ceil(dt / STEP - 1e-9);
  for (let i = 0; i < count; i++) step(dt / count);
}

const matrix = new Matrix4();
const scale = new Vector3();

/** Where the mouth is and how it is turned, in the world of the host. Nothing need have been rendered. */
export function mouthAt(dog: Dog3D, position: Vector3, quaternion: Quaternion): void {
  matrix.identity();
  for (let object = dog.mouth; object !== dog.root.parent && object; object = object.parent!) {
    object.updateMatrix();
    matrix.premultiply(object.matrix);
  }
  matrix.decompose(position, quaternion, scale);
}

/** Whether the dog is down, and has to get up before it can do anything. */
export const isDown = (dog: Dog3D) => ['sit', 'lie', 'beg', 'sulk', 'speak'].includes(dog.action);
/** How long that takes, in seconds. */
export const GET_UP = 0.9;

/** One step of the dog, which is then moved over the ground as its host would move it. */
export function stepDog(dog: Dog3D, dt: number): void {
  dog.update(dt);
  const far = dog.groundSpeed * dog.root.scale.x * dt;
  dog.root.position.x += far * Math.sin(dog.travelDirection);
  dog.root.position.z += far * Math.cos(dog.travelDirection);
}

/** Lets the dog look at a point of the world. */
export function lookAtPoint(dog: Dog3D, point: Point): void {
  const { position, scale: size } = dog.root;
  dog.lookAt({ x: (point.x - position.x) / size.x, y: (point.y - position.y) / size.x, z: (point.z - position.z) / size.x });
}

export const wrap = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));

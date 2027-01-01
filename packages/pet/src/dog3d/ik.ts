import { Matrix4, Quaternion, Vector3 } from 'three';

const line = new Vector3();
const bend = new Vector3();

/**
 * The middle joint of a limb with two bones of lengths `upper` and `lower` that runs from `start` to `end`. It
 * points toward `pole`. Returns how far `end` is out of reach (0 when it is not); the limb is then straight.
 */
export function middleJoint(start: Vector3, end: Vector3, upper: number, lower: number, pole: Vector3, out: Vector3): number {
  line.subVectors(end, start);
  const wanted = line.length();
  line.divideScalar(wanted || 1);
  const reach = Math.min(Math.max(wanted, Math.abs(upper - lower)), upper + lower);
  const cos = Math.min(1, Math.max(-1, (upper * upper + reach * reach - lower * lower) / (2 * upper * reach)));
  bend.copy(pole).addScaledVector(line, -pole.dot(line)).normalize();
  out.copy(start).addScaledVector(line, upper * cos).addScaledVector(bend, upper * Math.sqrt(1 - cos * cos));
  return Math.abs(wanted - reach);
}

const x = new Vector3();
const y = new Vector3();
const z = new Vector3();
const basis = new Matrix4();

/** The rotation whose Y axis runs along `along` and whose X axis is as near to `side` as that allows. */
export function frameAlong(along: Vector3, side: Vector3, out: Quaternion): Quaternion {
  y.copy(along).normalize();
  x.copy(side).addScaledVector(y, -side.dot(y)).normalize();
  z.crossVectors(x, y);
  return out.setFromRotationMatrix(basis.makeBasis(x, y, z));
}

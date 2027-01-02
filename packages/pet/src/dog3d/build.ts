/**
 * How this dog is built, read from its skeleton and its mesh as they were modelled. Everything that depends on the
 * size or the proportions of a model comes from here, so another model with the same bones needs no new numbers.
 */
import { Quaternion, SkinnedMesh, Vector3, type BufferAttribute, type Object3D } from 'three';
import { isFront, LEGS, sideOf, type LegName, type Rig, type RigBone } from './bones.js';
import { clamp, DUTY, gaitFor, trotFor, type Gait } from './gait.js';
import { frameAlong } from './ik.js';

const X = new Vector3(1, 0, 0);

export interface Leg {
  front: boolean;
  side: number;
  /** A joint near the spine that only carries the leg: the shoulder blade, where the model has one. */
  blade: RigBone | null;
  /** Shoulder or hip, elbow or knee, wrist or hock, and the paw if it can bend against the foot above it. */
  top: RigBone;
  middle: RigBone;
  ankle: RigBone;
  paw: RigBone | null;
  upper: number;
  lower: number;
  upperRest: Quaternion;
  lowerRest: Quaternion;
  /** Where the foot touches the ground, as modelled: near the front of the paw. It is what is planted. */
  contact: Vector3;
  /** From there to the paw joint, and from the paw joint to the ankle. Without a paw joint the first is zero. */
  toPaw: Vector3;
  toAnkle: Vector3;
  /** What is behind the contact point, down on the ground. */
  heel: number;
  /** Turn that lays the foot down on its heel, the paw staying flat. */
  flat: number;
}

/** Heights of the hip and shoulder joints. */
export interface Heights {
  hips: number;
  shoulders: number;
}

export interface Build {
  legs: Record<LegName, Leg>;
  gait: Gait;
  trot: Gait;
  /** Where the dog holds things: at the front of the muzzle, from the joint of the head, as modelled. */
  mouth: Vector3;
  /** The middle of the dog, in the model. */
  middle: Vector3;
  /** Nose to tail, and the top of the head. */
  length: number;
  height: number;
  /** Halfway between the two hip joints, and between the two shoulder joints. */
  hips: Vector3;
  shoulders: Vector3;
  stand: Heights;
  walk: Heights;
  sit: Heights;
  lie: Heights;
  /** Lying with the chest all the way down. */
  flat: Heights;
  /** How far the chin is below the joint of the head, and the middle of the head above it. */
  chin: number;
  headMiddle: number;
  /** The loose skin between the shoulder blades, on top: what a dog is picked up by. */
  scruff: Vector3;
  /** Half the distance between the feet of a pair, and where they belong along the body. */
  frontWidth: number;
  hindWidth: number;
  frontZ: number;
  hindZ: number;
  walkHindZ: number;
  sitHindZ: number;
  lieFrontZ: number;
  lieHindZ: number;
  /** Turns that undo a head and a tail that were modelled looking or hanging to one side. */
  headStraight: number;
  tailStraight: Quaternion[];
  /** Angle of the root of the tail above level. */
  tailAngle: number;
}

/** How much the front half of a sitting dog is bent up against its back half. */
export const SIT_CHEST = -0.16;
export const LIE_CHEST = -0.06;
/** Share of a leg's length it may be stretched to. */
export const STRETCH = 0.985;
/** The shoulder blade glides along with the leg by this share of how far the leg reaches. */
export const GLIDE = 0.16;

interface Flesh {
  position: Vector3;
  bone: Object3D;
}

/** The dog's own mesh, not the loose curls that `applyDogLook` adds. */
export function furMesh(scene: Object3D): SkinnedMesh {
  let found: SkinnedMesh | undefined;
  scene.traverse((object) => {
    if (object instanceof SkinnedMesh && !object.userData.isTuft) found ??= object;
  });
  if (!found) throw new Error('the dog model has no skinned mesh');
  return found;
}

/** Every vertex as modelled, with the bone that moves it most. */
function readFlesh(mesh: SkinnedMesh): Flesh[] {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes as Record<string, BufferAttribute>;
  return Array.from({ length: position!.count }, (_, i) => {
    let most = 0;
    for (let k = 1; k < 4; k++) if (skinWeight!.getComponent(i, k) > skinWeight!.getComponent(i, most)) most = k;
    return { position: new Vector3().fromBufferAttribute(position!, i), bone: mesh.skeleton.bones[skinIndex!.getComponent(i, most)]! };
  });
}

const ease = (u: number) => u * u * (3 - 2 * u);

/** How far to each side of the middle the skin of the breast is not the legs', as a share of how far the paws are. */
const BREAST = 0.95;
/** How far down between the legs that goes on, as a share of its height. */
const BREAST_FADE = 0.35;

/**
 * Repairs what an automatic rig gets wrong in the legs:
 * - skin of the breast that hangs on the front legs, on the left one right beside the right one, and so is drawn out
 *   to a web between them when they part.
 * And below the middle of them, where they are apart:
 * - a leg that is partly carried by its neighbour, and so drags along when that one steps;
 * - a paw bone that moves nothing, with the paw hanging on the bone above, so that it tips over with the leg;
 * - a sole that is partly carried by the foot above the paw, and so creeps when the heel goes down or up.
 * The curls of `applyDogLook` are mended along. What has none of these faults stays as it is.
 */
export function mendLegs(scene: Object3D, rig: Rig): void {
  const flesh = readFlesh(furMesh(scene));
  const moved = new Set(flesh.map(({ bone }) => bone));
  const [left, right] = [rig.legs.frontLeft[3].restPosition.x, rig.legs.frontRight[3].restPosition.x];
  const breast = { x: (left + right) / 2, width: (BREAST * Math.abs(left - right)) / 2, low: Infinity };
  // Its lowest point in the middle is where the front legs part.
  const { z: shoulderZ } = rig.legs.frontLeft[1].restPosition;
  for (const { position: p } of flesh) if (Math.abs(p.x - breast.x) < 0.1 * breast.width && Math.abs(p.z - shoulderZ) < breast.width) breast.low = Math.min(breast.low, p.y);
  scene.traverse((object) => {
    if (!(object instanceof SkinnedMesh)) return;
    const { position, skinIndex, skinWeight } = object.geometry.attributes as Record<string, BufferAttribute>;
    const { bones } = object.skeleton;
    const chest = bones.indexOf(rig.chest.object as never);
    const legs = LEGS.map((name) => {
      const own = rig.legs[name].map((bone) => bones.indexOf(bone.object as never));
      const last = rig.legs[name][3];
      const below = 0.55 * rig.legs[name][0].restPosition.y;
      return { own, front: isFront(name), below: isFront(name) ? Math.min(below, breast.low) : below, paw: last.restPosition, idle: !moved.has(last.object) };
    });
    const owner = new Map(legs.flatMap((leg) => leg.own.map((bone, at) => [bone, { leg, at }] as const)));
    for (let i = 0; i < position!.count; i++) {
      const y = position!.getY(i);
      const weights = new Map<number, number>();
      for (let k = 0; k < 4; k++) {
        const bone = skinIndex!.getComponent(i, k);
        weights.set(bone, (weights.get(bone) ?? 0) + skinWeight!.getComponent(i, k));
      }
      let changed = false;
      const give = (from: number, to: number, amount: number) => {
        if (amount <= 0 || from === to) return;
        weights.set(from, weights.get(from)! - amount);
        weights.set(to, (weights.get(to) ?? 0) + amount);
        changed = true;
      };
      const inBreast = (1 - ease(clamp(Math.abs(position!.getX(i) - breast.x) / breast.width, 0, 1))) * ease(clamp(1 + (y - breast.low) / (BREAST_FADE * breast.low), 0, 1));
      for (const [bone, weight] of [...weights]) if (owner.get(bone)?.leg.front) give(bone, chest, weight * inBreast);
      const main = owner.get([...weights].reduce((a, b) => (b[1] > a[1] ? b : a))[0]);
      if (main && y <= main.leg.below) {
        const { leg } = main;
        for (const [bone, weight] of [...weights]) {
          const other = owner.get(bone);
          if (other && other.leg !== leg) give(bone, leg.own[other.at]!, weight);
        }
        const { y: pawY, z: pawZ } = leg.paw;
        const share = leg.idle
          ? ease(clamp((2.4 * pawY - y) / (1.8 * pawY), 0, 1))
          : // Only ahead of the joint: what is behind it has to go down with the heel.
            ease(clamp((1.3 * pawY - y) / (0.8 * pawY), 0, 1)) * ease(clamp((position!.getZ(i) - pawZ) / (0.5 * pawY) + 0.5, 0, 1));
        give(leg.own[2]!, leg.own[3]!, (weights.get(leg.own[2]!) ?? 0) * share);
      }
      if (!changed) continue;
      const kept = [...weights].filter(([, weight]) => weight > 0).sort((a, b) => b[1] - a[1]).slice(0, 4);
      const total = kept.reduce((sum, [, weight]) => sum + weight, 0);
      for (let k = 0; k < 4; k++) {
        skinIndex!.setComponent(i, k, kept[k]?.[0] ?? 0);
        skinWeight!.setComponent(i, k, (kept[k]?.[1] ?? 0) / total);
      }
    }
    skinIndex!.needsUpdate = skinWeight!.needsUpdate = true;
  });
}

function readLeg(rig: Rig, name: LegName, middleX: number, flesh: Flesh[], height: number): Leg {
  const bones = rig.legs[name];
  const [first, second, third, last] = bones;
  const off = (bone: RigBone) => Math.abs(bone.restPosition.x - middleX);
  const hasBlade = off(first) < 0.4 * off(last);
  const [blade, top, middle, ankle, paw] = hasBlade ? [first, second, third, last, null] : [null, first, second, third, last];
  const own = new Set<Object3D>(bones.map((bone) => bone.object));
  const sole = flesh.filter(({ position, bone }) => own.has(bone) && position.y < 0.025 * height).map(({ position }) => position.z);
  const [back, tip] = [Math.min(...sole), Math.max(...sole)];
  const joint = (paw ?? ankle).restPosition;
  const contact = new Vector3(joint.x, 0, back + 0.8 * (tip - back));
  const toAnkle = new Vector3().subVectors(ankle.restPosition, joint);
  const along = (from: RigBone, to: RigBone) => new Vector3().subVectors(to.restPosition, from.restPosition);
  return {
    front: isFront(name),
    side: sideOf(name),
    blade,
    top,
    middle,
    ankle,
    paw,
    upper: along(top, middle).length(),
    lower: along(middle, ankle).length(),
    upperRest: frameAlong(along(top, middle), X, new Quaternion()).invert(),
    lowerRest: frameAlong(along(middle, ankle), X, new Quaternion()).invert(),
    contact,
    toPaw: new Vector3().subVectors(joint, contact),
    toAnkle,
    heel: contact.z - back,
    // From where the ankle is above and behind the paw joint down to almost level with it.
    flat: paw ? Math.min(0, 0.3 - Math.atan2(toAnkle.y, -toAnkle.z)) : 0,
  };
}

/**
 * How high the top of a leg can be with its contact point `ahead` of it, if the heel may come up by `heel` radians.
 */
function reachable(leg: Leg, ahead: number, heel: number): number {
  let best = 0;
  for (let i = 0; i <= 8; i++) {
    const [sin, cos] = [Math.sin((heel * i) / 8), Math.cos((heel * i) / 8)];
    const y = leg.toPaw.y + leg.toAnkle.y;
    const z = leg.toPaw.z + leg.toAnkle.z;
    const dz = ahead + y * sin + z * cos;
    const reach = (leg.upper + leg.lower) * STRETCH;
    if (Math.abs(dz) < reach) best = Math.max(best, y * cos - z * sin + Math.sqrt(reach * reach - dz * dz));
  }
  return best;
}

/** From the hips to the shoulders, standing level, with the front half bent by `chestPitch`. In y and z. */
export function bentTrunk(rig: Rig, hips: Vector3, shoulders: Vector3, chestPitch: number, out: Vector3): Vector3 {
  const { spine, chest } = rig;
  const half = chestPitch / 2;
  out.subVectors(shoulders, chest.restPosition).applyAxisAngle(X, half).add(chest.restPosition);
  out.sub(spine.restPosition).applyAxisAngle(X, half).add(spine.restPosition).sub(hips);
  return out;
}

/** Pitch at which the trunk `bent` has the shoulders `rise` above the hips. */
export function trunkPitch(bent: Vector3, rise: number): number {
  const length = Math.hypot(bent.y, bent.z);
  return Math.acos(clamp(rise / length, -1, 1)) - Math.atan2(bent.z, bent.y);
}

export function measure(scene: Object3D, rig: Rig): Build {
  const flesh = readFlesh(furMesh(scene));
  const low = new Vector3(Infinity, Infinity, Infinity);
  const high = low.clone().negate();
  for (const { position } of flesh) {
    low.min(position);
    high.max(position);
  }
  const height = high.y;
  const between = (a: RigBone, b: RigBone) => new Vector3().addVectors(a.restPosition, b.restPosition).multiplyScalar(0.5);
  const hips = between(rig.legs.hindLeft[0], rig.legs.hindRight[0]);
  const middle = new Vector3(hips.x, 0, (low.z + high.z) / 2);
  const legs = Object.fromEntries(LEGS.map((name) => [name, readLeg(rig, name, middle.x, flesh, height)])) as Record<LegName, Leg>;
  const shoulders = between(legs.frontLeft.top, legs.frontRight.top);
  const pairs = { front: [legs.frontLeft, legs.frontRight], hind: [legs.hindLeft, legs.hindRight] } as const;
  const gait = gaitFor(hips.y);

  const mean = (pair: readonly Leg[], value: (leg: Leg) => number) => pair.reduce((sum, leg) => sum + value(leg), 0) / pair.length;
  const width = (pair: readonly Leg[]) => mean(pair, (leg) => Math.abs(leg.contact.x - middle.x));
  const frontZ = mean(pairs.front, (leg) => leg.contact.z);
  const hindZ = mean(pairs.hind, (leg) => leg.contact.z);
  // Walking, the hind feet work nearer to below the hips than where they were left standing.
  const walkHindZ = hindZ + 0.4 * (Math.max(hindZ, hips.z) - hindZ);

  /** The height of a joint in a stance from `half` ahead to `half` behind. */
  const walkHeight = (pair: readonly Leg[], home: number, top: Vector3) => {
    const half = (gait.stride * DUTY) / 2;
    const glide = pair[0]!.front ? 1 - GLIDE : 1;
    const at = pair.map((leg) => Math.min(reachable(leg, (home - top.z + half) * glide, 0), reachable(leg, (home - top.z - half) * glide, 0.7)));
    return Math.min(0.965 * top.y, ...at);
  };
  const standHeight = (pair: readonly Leg[], home: number, top: Vector3) => Math.min(0.975 * top.y, ...pair.map((leg) => 0.985 * reachable(leg, home - top.z, 0)));
  const stand = { hips: standHeight(pairs.hind, hindZ, hips), shoulders: standHeight(pairs.front, frontZ, shoulders) };
  const walk = { hips: walkHeight(pairs.hind, walkHindZ, hips), shoulders: walkHeight(pairs.front, frontZ, shoulders) };

  // Sitting and lying, the body rests on its own flesh.
  const trunk = new Set<Object3D>([rig.trunk.object, rig.spine.object, rig.chest.object]);
  const body = flesh.filter(({ bone }) => trunk.has(bone)).map(({ position }) => position);
  const sink = 0.03 * hips.y;
  // The buttocks hang on the thigh bones.
  const thighs = new Set<Object3D>([rig.legs.hindLeft[0].object, rig.legs.hindRight[0].object]);
  const rump = flesh.filter(({ bone, position: p }) => thighs.has(bone) && p.z < hips.z && p.y > 0.8 * hips.y).map(({ position }) => position);
  const bent = bentTrunk(rig, hips, shoulders, SIT_CHEST, new Vector3());
  const sit = { hips: 0.35 * hips.y, shoulders: stand.shoulders };
  let sitPitch = 0;
  for (let i = 0; i < 12; i++) {
    sitPitch = trunkPitch(bent, sit.shoulders - sit.hips);
    const [sin, cos] = [Math.sin(sitPitch), Math.cos(sitPitch)];
    const lowest = [...body, ...rump].reduce((least, p) => Math.min(least, (p.y - hips.y) * cos - (p.z - hips.z) * sin), 0);
    sit.hips += (-lowest - sink - sit.hips) / 2;
  }
  // A soft belly spreads on the floor, more than a rump does.
  const belly = Math.min(...body.map(({ y }) => y)) + 0.09 * hips.y;
  const lie = { hips: hips.y - belly, shoulders: shoulders.y - belly };
  const sitHipsZ = shoulders.z - (bent.y * Math.sin(sitPitch) + bent.z * Math.cos(sitPitch));
  // The hock of a folded leg lies under the hip, and the foot ahead of it.
  const foot = mean(pairs.hind, (leg) => leg.toAnkle.length() - leg.toPaw.z);
  // The elbows rest on their own fur: on what is behind them as long as the legs are upright.
  const elbow = mean(pairs.front, (leg) => {
    const at = leg.middle.restPosition;
    const near = flesh.filter(({ bone, position: p }) => (bone === leg.top.object || bone === leg.middle.object) && Math.abs(p.y - at.y) < 0.08 * hips.y);
    return 0.85 * near.reduce((most, { position: p }) => Math.max(most, at.z - p.z), 0);
  });
  const flat = { ...lie };
  // They hold the chest up a little, more so where the upper arm is long.
  lie.shoulders += 0.5 * Math.max(0, elbow + 0.7 * mean(pairs.front, (leg) => leg.upper) - lie.shoulders);
  const lieFrontZ =
    shoulders.z +
    mean(pairs.front, (leg) => {
      const back = Math.sqrt(Math.max(0, leg.upper ** 2 - (lie.shoulders - elbow) ** 2));
      const ahead = Math.sqrt(Math.max(0, leg.lower ** 2 - (elbow - leg.toPaw.y) ** 2));
      return ahead - back + leg.toAnkle.length() - leg.toPaw.z;
    });

  const head = rig.head.restPosition;
  const chin = head.y - Math.min(...flesh.filter(({ bone, position: p }) => bone === rig.head.object && p.z > head.z).map(({ position: p }) => p.y));
  const scruff = flesh
    .filter(({ bone, position: p }) => trunk.has(bone) && Math.abs(p.x - middle.x) < 0.06 * hips.y && Math.abs(p.z - shoulders.z) < 0.1 * hips.y)
    .reduce((top, { position: p }) => (p.y > top.y ? p : top), shoulders)
    .clone();
  const nose = flesh.reduce((a, b) => (b.position.z > a.position.z ? b : a)).position;
  const tailStraight: Quaternion[] = [];
  rig.tail.forEach((bone, i) => {
    const next = rig.tail[i + 1];
    if (!next) return tailStraight.push(tailStraight.at(-1)!.clone());
    const is = new Vector3().subVectors(next.restPosition, bone.restPosition).normalize();
    tailStraight.push(new Quaternion().setFromUnitVectors(is, is.clone().setX(0).normalize()));
  });
  // A little behind the tip of the nose, in the lower part of the muzzle.
  const skull = flesh.filter(({ bone }) => bone === rig.head.object).map(({ position }) => position);
  const tip = skull.reduce((a, b) => (b.z > a.z ? b : a));
  const back = 0.14 * (tip.z - head.z);
  const muzzle = skull.filter((p) => Math.abs(p.z - (tip.z - back)) < 0.4 * back);
  const span = (value: (p: Vector3) => number) => [Math.min(...muzzle.map(value)), Math.max(...muzzle.map(value))] as const;
  const [[x0, x1], [y0, y1]] = [span((p) => p.x), span((p) => p.y)];
  const mouth = new Vector3((x0 + x1) / 2, y0 + 0.3 * (y1 - y0), tip.z - back).sub(head);
  const [root, , end] = rig.tail.map((bone) => bone.restPosition) as [Vector3, Vector3, Vector3];

  return {
    legs,
    gait,
    trot: trotFor(hips.y),
    mouth,
    middle,
    length: high.z - low.z,
    height,
    hips,
    shoulders,
    stand,
    walk,
    sit,
    lie,
    flat,
    chin,
    headMiddle: (height - head.y - chin) / 2,
    scruff,
    frontWidth: width(pairs.front),
    hindWidth: width(pairs.hind),
    frontZ,
    hindZ,
    walkHindZ,
    sitHindZ: sitHipsZ + foot + 0.08 * hips.y,
    lieFrontZ,
    lieHindZ: hips.z + foot - 0.02 * hips.y,
    headStraight: -Math.atan2(nose.x - middle.x, nose.z - head.z),
    tailStraight,
    tailAngle: Math.atan2(end.y - root.y, root.z - end.z),
  };
}

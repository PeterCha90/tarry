/**
 * Moves the bones of the 3D dog. No DOM and no renderer in here, so the desktop and the phone share it: the host
 * loads the model, puts `root` in its scene, says what the dog does, and calls `update` once per frame.
 *
 * The dog walks in a world of its own and `root` stays where the host put it. The host moves its window (or the
 * scenery) by `groundSpeed`, along `travelDirection`, and the feet then stand still on the screen.
 */
import { Group, Quaternion, Vector3, type Object3D } from 'three';
import { carry, isFront, LEGS, readRig, sideOf, writeBone, type LegName, type Rig, type RigBone } from './bones.js';
import { Feet, type Body } from './feet.js';
import { bodySway, clamp, smooth, WALK_SPEED } from './gait.js';
import { frameAlong, middleJoint } from './ik.js';
import { ACTIONS, blendInto, SPIN_SECONDS, standing, type ActionName, type Pose } from './pose.js';
import { Spring } from './spring.js';

export interface Dog3D {
  readonly root: Group;
  update(dtSeconds: number): void;
  /** Starts an action, blending from whatever the dog is doing. Setting the one it is in does nothing. */
  setAction(name: ActionName): void;
  readonly action: ActionName;
  /** Which way to face: 0 is +Z, and a quarter turn (positive) is +X. The dog turns there on its feet. */
  setHeading(radians: number, immediately?: boolean): void;
  readonly heading: number;
  /** A point to look at, from the dog's place on the ground in `root`'s axes, or null to look where it likes. */
  lookAt(point: { x: number; y: number; z: number } | null): void;
  /**
   * How fast the host moves the dog, in units per second, and which way (as a heading). Without it, or after
   * `null`, the `walk` action goes at `walkSpeed` the way the dog faces.
   */
  setTravel(speed: number | null, direction?: number): void;
  /** Units per second the ground passes under the dog right now. */
  readonly groundSpeed: number;
  readonly travelDirection: number;
  /** Full walking speed. */
  readonly walkSpeed: number;
  /** For tests and tools: where a foot's contact point is drawn, in the world the dog walks in, and if it is down. */
  footContact(leg: LegName): { x: number; y: number; z: number; down: boolean };
}

/** The middle of the model is a little to its right. */
const MIDDLE_X = -0.046;
/** Where a foot touches the ground, in front of its last joint. It is what is planted, and the foot rolls over it. */
const TOES = { front: 0.1, hind: 0.07 };
/** What is behind that point, down to the ground, when the toes are lifted. */
const HEEL = { front: 0.2, hind: 0.2 };
/** Share of a leg's length it is stretched to before the heel comes up. */
const STRETCH = 0.985;
const MAX_HEEL = 1;
/** Height of the hips and shoulders at which the legs can still step. */
const CROUCH = 0.52;
/** How far they are from the middle of the trunk. */
const SHOULDERS = 0.7;
const HIPS = 0.44;
const LIFT = { front: 0.15, hind: 0.12 };
const TURN_SPEED = 3.2;
const LOOK = { yaw: 1.45, up: -0.55, down: 0.6, chest: 0.16 };
/** Puts the modelled tail, which hangs to the left, in the middle: roll for each bone from root to tip. */
const TAIL_STRAIGHT = [0.02, 0.05, 0.04, 0.22, 0.1, 0];
/** The head was modelled looking a little to its right. */
const HEAD_STRAIGHT = 0.13;
const TAIL_SHARE = [0.34, 0.24, 0.16, 0.12, 0.08, 0.06];

const UPRIGHT = new Set<ActionName>(['idle', 'happy', 'bark']);

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const q = new Quaternion();
const q2 = new Quaternion();
const v = new Vector3();
const w = new Vector3();

/** Yaw, then pitch, then roll, in the parent's axes. */
const turned = (out: Quaternion, pitch: number, yaw: number, roll: number) =>
  out.setFromAxisAngle(Y, yaw).multiply(q2.setFromAxisAngle(X, pitch)).multiply(q2.setFromAxisAngle(Z, roll));
const nearest = (angle: number, to: number) => angle - 2 * Math.PI * Math.round((angle - to) / (2 * Math.PI));

interface Leg {
  bones: [RigBone, RigBone, RigBone, RigBone];
  upper: number;
  lower: number;
  upperRest: Quaternion;
  lowerRest: Quaternion;
  /** From the contact point to the joint above the foot, with the foot flat. */
  ankle: Vector3;
  front: boolean;
  side: number;
  contact: Vector3;
}

function readLeg(rig: Rig, name: LegName): Leg {
  const bones = rig.legs[name];
  const [top, middle, ankle, toe] = bones.map((b) => b.restPosition) as [Vector3, Vector3, Vector3, Vector3];
  const front = isFront(name);
  const contact = new Vector3(toe.x, 0, toe.z + (front ? TOES.front : TOES.hind));
  return {
    bones,
    upper: top.distanceTo(middle),
    lower: middle.distanceTo(ankle),
    upperRest: frameAlong(v.subVectors(middle, top), X, new Quaternion()).invert(),
    lowerRest: frameAlong(v.subVectors(ankle, middle), X, new Quaternion()).invert(),
    ankle: new Vector3().subVectors(ankle, contact),
    front,
    side: sideOf(name),
    contact,
  };
}

export function createDog3D(scene: Object3D, random: () => number = Math.random): Dog3D {
  const rig = readRig(scene);
  const root = new Group();
  const facing = new Group();
  scene.position.x -= MIDDLE_X;
  facing.add(scene);
  root.add(facing);

  const bones = [rig.trunk, rig.spine, rig.chest, rig.neck, rig.head, ...LEGS.flatMap((leg) => rig.legs[leg]), ...rig.tail];
  const locals = new Map(bones.map((bone) => [bone, { turn: bone.object.quaternion.clone() }]));
  const legs = Object.fromEntries(LEGS.map((name) => [name, readLeg(rig, name)])) as Record<LegName, Leg>;

  const body: Body = { x: 0, z: 0, heading: 0, velocity: { x: 0, z: 0 }, turnRate: 0 };
  const heading = new Spring(0, 1.9, 1);
  let wantedHeading = 0;
  /** Heading that is still to come from a spin. */
  let spun = 0;
  let travel: { speed: number; direction: number | null } | null = null;
  const pace = new Spring(0, 1.1, 1);

  let layers: { name: ActionName; t: number; share: number }[] = [{ name: 'idle', t: 0, share: 1 }];
  const walking = { share: 0 };
  const held = { shoulders: new Spring(0, 2.4, 1), hips: new Spring(0, 2.4, 1) };
  let pose: Pose = ACTIONS.idle.pose(0);
  const home = (leg: LegName) => {
    const front = isFront(leg);
    return { x: sideOf(leg) * (front ? pose.frontWidth : pose.hindWidth), z: front ? pose.frontZ : pose.hindZ };
  };
  const feet = new Feet(body, home);

  let target: { x: number; y: number; z: number } | null = null;
  const look = { yaw: new Spring(0, 1.5, 0.9), pitch: new Spring(0, 1.5, 0.95), roll: new Spring(0, 1.3, 0.9) };
  const wander = { yaw: 0, pitch: 0, roll: 0, left: 2 + 2 * random(), away: false };
  const tail = TAIL_SHARE.map((_, i) => ({ yaw: new Spring(0, 2.6 - 0.22 * i, 0.32), lift: new Spring(0, 2.8 - 0.25 * i, 0.38) }));
  let wagPhase = 0;
  let carried = { yaw: 0, height: 0, rate: 0, climb: 0 };
  let first = true;

  const currentAction = () => layers.at(-1)!.name;

  function setAction(name: ActionName) {
    if (currentAction() === name) return;
    if (name === 'spin') spun = 2 * Math.PI;
    else if (spun) {
      // Left early: finish at the nearest way round.
      spun = 0;
      wantedHeading = nearest(wantedHeading, heading.value);
    }
    layers.push({ name, t: 0, share: 0 });
  }

  function blendLayers(dt: number) {
    for (const layer of layers) layer.t += dt;
    const top = layers.at(-1)!;
    top.share = Math.min(1, top.share + dt / ACTIONS[top.name].blend);
    if (top.share === 1) layers = [top];
    pose = standing();
    layers.forEach(({ name, t, share }, i) => {
      const next = ACTIONS[name].pose(t);
      // A dog that is moved or turned walks, whatever it was told.
      if (UPRIGHT.has(name)) blendInto(next, ACTIONS.walk.pose(0), 0.8 * smooth(clamp(feet.effort, 0, 1)));
      blendInto(pose, next, i ? smooth(share) : 1);
    });
  }

  function moveBody(dt: number) {
    if (spun) {
      const turn = Math.min(spun, (2 * Math.PI * dt) / SPIN_SECONDS);
      spun -= turn;
      wantedHeading += turn;
      if (spun < 1e-6) {
        spun = 0;
        setAction('idle');
      }
    }
    const before = heading.value;
    heading.update(dt, wantedHeading);
    heading.value = clamp(heading.value, before - TURN_SPEED * dt, before + TURN_SPEED * dt);
    body.turnRate = dt ? (heading.value - before) / dt : 0;
    heading.velocity = clamp(heading.velocity, -TURN_SPEED, TURN_SPEED);
    body.heading = heading.value;

    const auto = pace.update(dt, travel === null && currentAction() === 'walk' ? WALK_SPEED : 0);
    const speed = travel ? travel.speed : auto < 0.01 ? 0 : auto;
    const direction = travel?.direction ?? body.heading;
    body.velocity = { x: speed * Math.sin(direction), z: speed * Math.cos(direction) };
    body.x += body.velocity.x * dt;
    body.z += body.velocity.z * dt;
  }

  function moveLook(dt: number) {
    let [yaw, pitch, roll] = [0, 0, 0];
    if (target) {
      const { position } = rig.head;
      // The head, in the axes of `root`.
      v.copy(position).setX(position.x - MIDDLE_X).applyAxisAngle(Y, body.heading);
      const [dx, dy, dz] = [target.x - v.x, target.y - v.y, target.z - v.z];
      yaw = nearest(Math.atan2(dx, dz) - body.heading, 0);
      // Behind its back there is no better side: it keeps the one it is on.
      if (Math.abs(yaw) > 2.4) yaw = Math.abs(yaw) * (Math.sign(look.yaw.value) || 1);
      pitch = -Math.atan2(dy, Math.hypot(dx, dz));
    } else if (feet.effort < 0.15) {
      wander.left -= dt;
      if (wander.left <= 0) {
        wander.away = !wander.away && random() < 0.75;
        wander.left = wander.away ? 0.9 + 1.6 * random() : 2 + 4 * random();
        wander.yaw = wander.away ? (random() < 0.5 ? -1 : 1) * (0.3 + 0.55 * random()) : 0;
        wander.pitch = wander.away ? -0.15 + 0.3 * random() : 0;
        wander.roll = random() < 0.35 ? (random() < 0.5 ? -0.22 : 0.22) : 0;
      }
      ({ yaw, pitch, roll } = wander);
    }
    look.yaw.update(dt, clamp(yaw, -LOOK.yaw, LOOK.yaw) * pose.look);
    look.pitch.update(dt, clamp(pitch, LOOK.up, LOOK.down) * pose.look);
    look.roll.update(dt, roll * pose.look);
  }

  function poseTrunk() {
    const g = walking.share;
    const sway = bodySway(feet.phase);
    const { trunk, spine, chest, neck, head } = rig;
    // The hips are behind the middle of the trunk and the shoulders ahead of it, so unequal heights tilt it.
    const tilt = (g * (sway.hips - sway.shoulders)) / (HIPS + SHOULDERS);
    trunk.position.copy(trunk.restPosition);
    trunk.position.x += pose.x + g * sway.side;
    trunk.position.y += pose.y + (g * (sway.hips + sway.shoulders)) / 2;
    trunk.position.z += pose.z;
    const yaw = pose.yaw + g * sway.hipYaw;
    const roll = pose.roll + g * sway.hipRoll;
    turned(trunk.turn, pose.pitch + tilt, yaw, roll);

    // The front half turns against the back half, in two bones.
    const chestYaw = (pose.chestYaw + g * (sway.shoulderYaw - sway.hipYaw) + look.yaw.value * LOOK.chest) / 2;
    const chestRoll = (g * (sway.shoulderRoll - sway.hipRoll)) / 2;
    for (const bone of [spine, chest]) {
      carry(bone);
      bone.turn.copy(bone.parent!.turn).multiply(turned(q, pose.chestPitch / 2, chestYaw, chestRoll));
    }

    // The head is held level whatever the body does; a small nod is left, late behind the shoulders.
    const nod = g * 0.035 * Math.cos(4 * Math.PI * (feet.phase - 0.12));
    turned(head.turn, pose.headPitch + look.pitch.value + nod, pose.headYaw + look.yaw.value + HEAD_STRAIGHT, pose.headRoll + look.roll.value);
    carry(neck);
    neck.turn.copy(chest.turn).slerp(head.turn, 0.45).multiply(q.setFromAxisAngle(X, pose.neckPitch));
    carry(head);
  }

  function poseLeg(name: LegName) {
    const leg = legs[name];
    const foot = feet.feet[name];
    const [top, middle, ankle, toe] = leg.bones;
    const { front, side } = leg;
    const g = walking.share;

    carry(top);
    // A crouching dog shuffles its feet rather than lifting them.
    const low = clamp((top.position.y - 0.15) / 0.55, 0.2, 1);

    // The foot, from the world into the model's axes.
    const [sin, cos] = [Math.sin(body.heading), Math.cos(body.heading)];
    const [dx, dz] = [foot.x - body.x, foot.z - body.z];
    const contact = leg.contact.set(MIDDLE_X + dx * cos - dz * sin, foot.lift * (front ? LIFT.front : LIFT.hind) * low, dx * sin + dz * cos);
    let yaw = foot.yaw - body.heading;
    let pitch = front ? pose.frontFoot : pose.hindFoot;
    if (foot.swing !== null) {
      // It trails behind the lower leg, then the toes come up to land.
      const s = foot.swing;
      pitch += (front ? 0.95 : 0.7) * Math.sin(Math.PI * clamp(s / 0.72, 0, 1)) ** 1.3 * clamp(foot.seconds * 4, 0.4, 1) * (0.35 + 0.65 * g) * low;
      pitch -= 0.16 * Math.sin(Math.PI * clamp((s - 0.66) / 0.34, 0, 1)) * g;
    }
    if (front && side > 0 && pose.paw > 0) {
      v.set(MIDDLE_X + pose.pawX, pose.pawY, pose.pawZ);
      contact.lerp(v, pose.paw);
      yaw *= 1 - pose.paw;
      pitch += (pose.pawPitch - pitch) * pose.paw;
    }

    // The shoulder blade glides with the leg, which is where much of a dog's reach comes from.
    if (front) {
      const reach = clamp(contact.z - TOES.front - top.position.z, -0.5, 0.5);
      top.position.z += 0.16 * reach;
      top.position.y -= 0.12 * Math.abs(reach) * (1 - pose.paw);
    }

    // Stretched too far, the heel comes off the ground and the foot rolls over its toes.
    const most = (leg.upper + leg.lower) * STRETCH;
    const ankleAt = (p: number) => {
      turned(ankle.turn, p, yaw, 0);
      ankle.position.copy(leg.ankle).applyQuaternion(ankle.turn).add(contact);
      if (p < 0 && pose.paw < 0.01) ankle.position.y += (front ? HEEL.front : HEEL.hind) * Math.sin(-p);
      return ankle.position.distanceTo(top.position);
    };
    if (ankleAt(pitch) > most) {
      let [low, high] = [pitch, MAX_HEEL];
      for (let i = 0; i < 12; i++) {
        const half = (low + high) / 2;
        if (ankleAt(half) > most) low = half;
        else high = half;
      }
      ankleAt(high);
    }

    // Elbows point back and knees forward, seen along the leg, so this also holds for a leg that lies on the ground.
    const across = v.set(1, 0, 0).applyQuaternion(top.parent!.turn).clone();
    const along = new Vector3().subVectors(ankle.position, top.position).normalize();
    const pole = new Vector3().crossVectors(across, along).multiplyScalar(front ? 1 : -1);
    let out = front ? pose.elbowsOut : pose.kneesOut;
    // With the foot behind a low rump the knee would go into the ground. It swings out to the side instead.
    out += (front ? 0.4 : 2.5) * Math.max(0, -pole.y) * smooth(clamp((0.75 - top.position.y) / 0.35, 0, 1));
    pole.addScaledVector(across, side * out);
    middleJoint(top.position, ankle.position, leg.upper, leg.lower, pole, middle.position);
    const hinge = new Vector3().crossVectors(along, pole).multiplyScalar(front ? 1 : -1).normalize();
    frameAlong(v.subVectors(middle.position, top.position), hinge, top.turn).multiply(leg.upperRest);
    frameAlong(v.subVectors(ankle.position, middle.position), hinge, middle.turn).multiply(leg.lowerRest);
    toe.turn.copy(ankle.turn);
    carry(toe);
  }

  function poseTail(dt: number) {
    wagPhase += pose.tailRate * dt;
    // What the root of the tail is carried along by: the tail stays behind and swings after it.
    const sway = bodySway(feet.phase);
    const yaw = body.heading + pose.yaw + walking.share * sway.hipYaw;
    const height = pose.y + walking.share * sway.hips - pose.pitch * 0.4;
    const rate = first || !dt ? 0 : (yaw - carried.yaw) / dt;
    const climb = first || !dt ? 0 : (height - carried.height) / dt;
    const [pushYaw, pushLift] = first ? [0, 0] : [rate - carried.rate, climb - carried.climb];
    carried = { yaw, height, rate, climb };
    rig.tail.forEach((bone, i) => {
      const share = TAIL_SHARE[i]!;
      const spring = tail[i]!;
      spring.yaw.velocity -= 0.3 * pushYaw * share;
      spring.lift.velocity -= 1.2 * pushLift * share;
      const wag = pose.tailWag * Math.sin(2 * Math.PI * wagPhase - 0.55 * i) * (i ? 0.55 : 1);
      const lift = i === 0 ? pose.tailLift : pose.tailCurl * (share + 0.1);
      if (first) [spring.yaw.value, spring.lift.value] = [wag, lift];
      spring.yaw.update(dt, wag);
      spring.lift.update(dt, lift);
      carry(bone);
      bone.turn.copy(bone.parent!.turn).multiply(turned(q, spring.lift.value, spring.yaw.value, TAIL_STRAIGHT[i]!));
    });
  }

  function update(dtSeconds: number) {
    const dt = clamp(dtSeconds, 0, 0.1);
    blendLayers(dt);
    moveBody(dt);
    feet.update(dt, body, home);
    // Going down it waits for the feet to get there: a body that lands on legs still under it would fold them double.
    const waiting = (front: boolean, height: number) => {
      const away = Math.max(...LEGS.filter((leg) => isFront(leg) === front).map((leg) => feet.distanceHome(leg, body, home(leg))));
      return Math.max(0, CROUCH - height) * smooth(clamp((away - 0.06) / 0.2, 0, 1));
    };
    const sin = Math.sin(pose.pitch);
    const shoulders = held.shoulders.update(dt, waiting(true, 0.76 + pose.y - SHOULDERS * sin));
    const hips = held.hips.update(dt, waiting(false, 0.92 + pose.y + HIPS * sin));
    pose.y += (shoulders * HIPS + hips * SHOULDERS) / (HIPS + SHOULDERS);
    pose.pitch += (hips - shoulders) / (HIPS + SHOULDERS);
    walking.share = smooth(clamp(feet.effort, 0, 1));
    moveLook(dt);
    poseTrunk();
    LEGS.forEach(poseLeg);
    poseTail(dt);
    for (const bone of bones) writeBone(bone, locals.get(bone)!, bone === rig.trunk || bone === legs.frontLeft.bones[0] || bone === legs.frontRight.bones[0]);
    facing.rotation.y = body.heading;
    first = false;
  }
  update(0);

  return {
    root,
    update,
    setAction,
    get action() {
      return currentAction();
    },
    setHeading(radians, immediately = false) {
      wantedHeading = radians;
      if (!immediately) return;
      heading.value = radians;
      heading.velocity = 0;
      body.heading = radians;
      feet.reset(body, home);
    },
    get heading() {
      return heading.value;
    },
    lookAt(point) {
      target = point && { x: point.x, y: point.y, z: point.z };
    },
    setTravel(speed, direction) {
      travel = speed === null ? null : { speed, direction: direction ?? null };
    },
    get groundSpeed() {
      return Math.hypot(body.velocity.x, body.velocity.z);
    },
    get travelDirection() {
      return Math.atan2(body.velocity.x, body.velocity.z);
    },
    walkSpeed: WALK_SPEED,
    footContact(name) {
      // Read from the drawn bone, so that a leg that cannot reach shows as a slide.
      const { bones, ankle } = legs[name];
      const { object } = bones[2];
      object.updateWorldMatrix(true, false);
      facing.worldToLocal(object.getWorldPosition(v));
      v.sub(w.copy(ankle).applyQuaternion(bones[2].turn));
      const [sin, cos] = [Math.sin(body.heading), Math.cos(body.heading)];
      return { x: body.x + v.x * cos + v.z * sin, y: v.y, z: body.z - v.x * sin + v.z * cos, down: feet.feet[name].swing === null };
    },
  };
}

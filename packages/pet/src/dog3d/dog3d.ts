/**
 * Moves the bones of the 3D dog. No DOM and no renderer in here, so the desktop and the phone share it: the host
 * loads the model, puts `root` in its scene, says what the dog does, and calls `update` once per frame.
 *
 * The dog walks in a world of its own and `root` stays where the host put it. The host moves its window (or the
 * scenery) by `groundSpeed`, along `travelDirection`, and the feet then stand still on the screen.
 */
import { Group, Quaternion, Vector3, type Object3D } from 'three';
import { carry, isFront, LEGS, readRig, sideOf, writeBone, type LegName } from './bones.js';
import { bentTrunk, GLIDE, measure, mendLegs, STRETCH, trunkPitch } from './build.js';
import { Feet, type Body } from './feet.js';
import { bodySway, clamp, smooth } from './gait.js';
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
  /** Nose to tail and top of the head, as modelled. `root` is below the middle of that. */
  readonly size: { length: number; height: number };
  /** For tests and tools: where a foot's contact point is drawn, in the world the dog walks in, and if it is down. */
  footContact(leg: LegName): { x: number; y: number; z: number; down: boolean };
}

const MAX_HEEL = 1;
/** How high a swinging foot is lifted, as a share of the height of the joint its leg hangs from. */
const LIFT = { front: 0.19, hind: 0.135 };
/** Share of their modelled height below which the hips and shoulders do not go while the feet still have to step. */
const CROUCH = 0.72;
const TURN_SPEED = 3.2;
const LOOK = { yaw: 1.45, up: -0.55, down: 0.6, chest: 0.16 };
const TAIL_SHARE = [0.34, 0.24, 0.16, 0.12, 0.08, 0.06];
/** Angle at which the tail of a dog that sits or lies leaves the body. */
const TAIL_ON_FLOOR = -0.25;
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

export function createDog3D(scene: Object3D, random: () => number = Math.random): Dog3D {
  const rig = readRig(scene);
  mendLegs(scene, rig);
  const build = measure(scene, rig);
  const { legs, gait, middle } = build;
  const root = new Group();
  const facing = new Group();
  scene.position.sub(middle);
  facing.add(scene);
  root.add(facing);

  const bones = [rig.trunk, rig.spine, rig.chest, rig.neck, rig.head, ...LEGS.flatMap((leg) => rig.legs[leg]), ...rig.tail];
  const locals = new Map(bones.map((bone) => [bone, { turn: bone.object.quaternion.clone() }]));
  /** Bones that are shifted, not only turned. */
  const shifted = new Set([rig.trunk, legs.frontLeft.top, legs.frontRight.top]);

  const body: Body = { x: 0, z: 0, heading: 0, velocity: { x: 0, z: 0 }, turnRate: 0 };
  const heading = new Spring(0, 1.9, 1);
  let wantedHeading = 0;
  /** Heading that is still to come from a spin. */
  let spun = 0;
  let travel: { speed: number; direction: number | null } | null = null;
  const pace = new Spring(0, 0.75, 1);
  /** The body leans into a start and back out of a stop. */
  const lean = new Spring(0, 1.3, 0.75);
  let speedBefore = 0;

  let layers: { name: ActionName; t: number; share: number }[] = [{ name: 'idle', t: 0, share: 1 }];
  const walking = { share: 0 };
  const held = { shoulders: new Spring(0, 2.4, 1), hips: new Spring(0, 2.4, 1) };
  let pose: Pose = ACTIONS.idle.pose(0, build);
  const home = (leg: LegName) => {
    const front = isFront(leg);
    return { x: sideOf(leg) * (front ? pose.frontWidth : pose.hindWidth), z: (front ? pose.frontZ : pose.hindZ) - middle.z };
  };
  const feet = new Feet(gait, body, home);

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
    pose = standing(build);
    layers.forEach(({ name, t, share }, i) => {
      const next = ACTIONS[name].pose(t, build);
      // A dog that is moved or turned walks, whatever it was told.
      if (UPRIGHT.has(name)) blendInto(next, ACTIONS.walk.pose(0, build), 0.8 * smooth(clamp(feet.effort, 0, 1)));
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

    const auto = pace.update(dt, travel === null && currentAction() === 'walk' ? gait.speed : 0);
    const speed = travel ? travel.speed : auto < 0.01 ? 0 : auto;
    const direction = travel?.direction ?? body.heading;
    body.velocity = { x: speed * Math.sin(direction), z: speed * Math.cos(direction) };
    if (dt) lean.update(dt, clamp((speed - speedBefore) / dt / gait.speed / 2.5, -1, 1));
    speedBefore = speed;
    body.x += body.velocity.x * dt;
    body.z += body.velocity.z * dt;
  }

  function moveLook(dt: number) {
    let [yaw, pitch, roll] = [0, 0, 0];
    if (target) {
      const { position } = rig.head;
      // The head, in the axes of `root`.
      v.copy(position).sub(middle).applyAxisAngle(Y, body.heading);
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
    const k = g * build.hips.y;
    const sway = bodySway(feet.phase);
    const { trunk, spine, chest, neck, head } = rig;
    const chestPitch = pose.chestPitch + g * sway.arch;

    // The trunk goes from the hips to the shoulders. The shoulders stay over the front feet.
    const bent = bentTrunk(rig, build.hips, build.shoulders, chestPitch, w);
    const hipsY = pose.hips + k * sway.hips;
    const pitch = trunkPitch(bent, pose.shoulders + k * sway.shoulders - hipsY);
    bent.applyAxisAngle(X, pitch);
    const hips = v.set(0, hipsY + pose.y, build.shoulders.z - bent.z + pose.z + 0.05 * lean.value * build.hips.y);
    const turnAbout = bent.multiplyScalar(0.5).add(hips);
    // Turned about its middle, and the root bone goes wherever that puts it.
    const yaw = pose.yaw + g * sway.hipYaw;
    const roll = pose.roll + g * sway.hipRoll;
    q.setFromAxisAngle(Y, yaw).multiply(q2.setFromAxisAngle(Z, roll)).multiply(q2.setFromAxisAngle(X, pose.pitch + 0.05 * lean.value));
    hips.sub(turnAbout).applyQuaternion(q).add(turnAbout);
    trunk.turn.copy(q).multiply(q2.setFromAxisAngle(X, pitch));
    trunk.position.subVectors(trunk.restPosition, build.hips).applyQuaternion(trunk.turn).add(hips);
    trunk.position.x += middle.x + pose.x + k * sway.side;
    leaning = pitch + pose.pitch;

    // The front half turns against the back half, in two bones.
    const chestYaw = (pose.chestYaw + g * (sway.shoulderYaw - sway.hipYaw) + look.yaw.value * LOOK.chest) / 2;
    const chestRoll = (g * (sway.shoulderRoll - sway.hipRoll)) / 2;
    for (const bone of [spine, chest]) {
      carry(bone);
      bone.turn.copy(bone.parent!.turn).multiply(turned(q, chestPitch / 2, chestYaw, chestRoll));
    }

    // The head is held level whatever the body does; a small nod is left, late behind the shoulders.
    const nod = g * sway.nod;
    turned(head.turn, pose.headPitch + look.pitch.value + nod, pose.headYaw + look.yaw.value + build.headStraight, pose.headRoll + look.roll.value);
    carry(neck);
    neck.turn.copy(chest.turn).slerp(head.turn, 0.45).multiply(q.setFromAxisAngle(X, pose.neckPitch));
    carry(head);
  }

  function poseLeg(name: LegName) {
    const leg = legs[name];
    const foot = feet.feet[name];
    const { blade, top, middle: joint, ankle, paw, front, side } = leg;
    const g = walking.share;
    const topRest = front ? build.shoulders.y : build.hips.y;
    if (blade) {
      carry(blade);
      blade.turn.copy(blade.parent!.turn);
    }
    carry(top);
    // A crouching dog shuffles its feet rather than lifting them.
    const low = clamp((top.position.y / topRest - 0.2) / 0.6, 0.2, 1);

    // The foot, from the world into the model's axes.
    const [sin, cos] = [Math.sin(body.heading), Math.cos(body.heading)];
    const [dx, dz] = [foot.x - body.x, foot.z - body.z];
    const contact = contacts[name].set(
      middle.x + dx * cos - dz * sin,
      foot.lift * (front ? LIFT.front : LIFT.hind) * topRest * low,
      middle.z + dx * sin + dz * cos,
    );
    let yaw = foot.yaw - body.heading;
    let pitch = 0;
    if (foot.swing !== null) {
      // It trails behind the lower leg, then the toes come up to land.
      const s = foot.swing;
      pitch += (front ? 0.95 : 0.7) * Math.sin(Math.PI * clamp(s / 0.72, 0, 1)) ** 1.3 * clamp(foot.seconds * 4, 0.4, 1) * (0.35 + 0.65 * g) * low;
      pitch -= 0.16 * Math.sin(Math.PI * clamp((s - 0.66) / 0.34, 0, 1)) * g;
    }
    const raised = front && side > 0 ? pose.paw : 0;
    if (raised > 0) {
      v.set(middle.x + pose.pawX, pose.pawY, pose.pawZ);
      contact.lerp(v, raised);
      yaw *= 1 - raised;
      pitch += (pose.pawPitch - pitch) * raised;
    }

    // The shoulder blade glides with the leg, which is where much of a dog's reach comes from.
    if (front) {
      const reach = clamp(contact.z + leg.toPaw.z + leg.toAnkle.z - top.position.z, -0.5, 0.5);
      top.position.z += GLIDE * reach;
      top.position.y -= 0.12 * Math.abs(reach) * (1 - raised);
    }

    const most = (leg.upper + leg.lower) * STRETCH;
    const lay = leg.flat * (front ? pose.frontFlat * (1 - raised) : pose.hindFlat);
    const ankleAt = (p: number) => {
      const pawTurn = turned((paw ?? ankle).turn, p, yaw, 0);
      ankle.position.copy(leg.toPaw).applyQuaternion(pawTurn).add(contact);
      if (p < 0 && raised < 0.01) ankle.position.y += leg.heel * Math.sin(-p);
      if (paw) {
        paw.position.copy(ankle.position);
        // Laid down, the foot goes back from the paw, which stays flat.
        turned(ankle.turn, p + lay, yaw, 0);
        ankle.position.add(w.copy(leg.toAnkle).applyQuaternion(ankle.turn));
      }
      return ankle.position.distanceTo(top.position);
    };
    // Stretched too far, the heel comes off the ground and the foot rolls over its toes.
    if (ankleAt(pitch) > most) {
      let [down, up] = [pitch, MAX_HEEL];
      for (let i = 0; i < 12; i++) {
        const half = (down + up) / 2;
        if (ankleAt(half) > most) down = half;
        else up = half;
      }
      ankleAt(up);
    }

    // Elbows point back and knees forward, seen along the leg, so this also holds for a leg that lies on the ground.
    const across = v.set(1, 0, 0).applyQuaternion((front ? rig.chest : rig.trunk).turn).clone();
    const along = new Vector3().subVectors(ankle.position, top.position).normalize();
    const pole = new Vector3().crossVectors(across, along).multiplyScalar(front ? 1 : -1);
    let out = front ? pose.elbowsOut : pose.kneesOut;
    // With the foot behind a low rump the knee would go into the ground. It swings out to the side instead.
    out += (front ? 0.4 : 1.2) * Math.max(0, -pole.y) * smooth(clamp((0.81 - top.position.y / topRest) / 0.38, 0, 1));
    pole.addScaledVector(across, side * out);
    middleJoint(top.position, ankle.position, leg.upper, leg.lower, pole, joint.position);
    const hinge = new Vector3().crossVectors(along, pole).multiplyScalar(front ? 1 : -1).normalize();
    frameAlong(v.subVectors(joint.position, top.position), hinge, top.turn).multiply(leg.upperRest);
    frameAlong(v.subVectors(ankle.position, joint.position), hinge, joint.turn).multiply(leg.lowerRest);
  }

  /** Pitch of the trunk, without its sway from side to side. */
  let leaning = 0;
  const contacts = Object.fromEntries(LEGS.map((leg) => [leg, new Vector3()])) as Record<LegName, Vector3>;

  function poseTail(dt: number) {
    wagPhase += pose.tailRate * dt;
    // What the root of the tail is carried along by: the tail stays behind and swings after it.
    const sway = bodySway(feet.phase);
    const yaw = body.heading + pose.yaw + walking.share * sway.hipYaw;
    const height = pose.y + pose.hips + walking.share * sway.hips * build.hips.y;
    const rate = first || !dt ? 0 : (yaw - carried.yaw) / dt;
    const climb = first || !dt ? 0 : (height - carried.height) / dt;
    const [pushYaw, pushLift] = first ? [0, 0] : [rate - carried.rate, climb - carried.climb];
    carried = { yaw, height, rate, climb };
    // Without the straightening, which each bone gets on its own.
    const bend = new Quaternion().copy(rig.trunk.turn);
    rig.tail.forEach((bone, i) => {
      const share = TAIL_SHARE[i]!;
      const spring = tail[i]!;
      spring.yaw.velocity -= 0.3 * pushYaw * share;
      spring.lift.velocity -= 1.2 * pushLift * share;
      const wag = pose.tailWag * Math.sin(2 * Math.PI * wagPhase - 0.55 * i) * (i ? 0.55 : 1);
      const lift = i === 0 ? pose.tailLift + pose.tailFloor * (TAIL_ON_FLOOR - build.tailAngle - leaning) : pose.tailCurl * (share + 0.1);
      if (first) [spring.yaw.value, spring.lift.value] = [wag, lift];
      spring.yaw.update(dt, wag);
      spring.lift.update(dt, lift);
      carry(bone);
      bend.multiply(turned(q, spring.lift.value, spring.yaw.value, 0));
      bone.turn.copy(bend).multiply(build.tailStraight[i]!);
    });
  }

  function update(dtSeconds: number) {
    const dt = clamp(dtSeconds, 0, 0.1);
    blendLayers(dt);
    moveBody(dt);
    feet.update(dt, body, home);
    // Going down it waits for the feet to get there: a body that lands on legs still under it would fold them double.
    const waiting = (front: boolean) => {
      const [height, rest] = front ? [pose.shoulders, build.shoulders.y] : [pose.hips, build.hips.y];
      const away = Math.max(...LEGS.filter((leg) => isFront(leg) === front).map((leg) => feet.distanceHome(leg, body, home(leg))));
      return Math.max(0, CROUCH * rest - height) * smooth(clamp((away / gait.stride - 0.05) / 0.18, 0, 1));
    };
    const [front, hind] = [waiting(true), waiting(false)];
    pose.shoulders += held.shoulders.update(dt, front);
    pose.hips += held.hips.update(dt, hind);
    walking.share = smooth(clamp(feet.effort, 0, 1));
    moveLook(dt);
    poseTrunk();
    LEGS.forEach(poseLeg);
    poseTail(dt);
    for (const bone of bones) writeBone(bone, locals.get(bone)!, shifted.has(bone));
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
    walkSpeed: gait.speed,
    size: { length: build.length, height: build.height },
    footContact(name) {
      // Read from the drawn bone, so that a leg that cannot reach shows as a slide.
      const { paw, ankle, toPaw } = legs[name];
      const bone = paw ?? ankle;
      bone.object.updateWorldMatrix(true, false);
      facing.worldToLocal(bone.object.getWorldPosition(v));
      v.sub(w.copy(toPaw).applyQuaternion(bone.turn));
      const [sin, cos] = [Math.sin(body.heading), Math.cos(body.heading)];
      return { x: body.x + v.x * cos + v.z * sin, y: v.y, z: body.z - v.x * sin + v.z * cos, down: feet.feet[name].swing === null };
    },
  };
}

/**
 * Moves the bones of the 3D dog. No DOM and no renderer in here, so the desktop and the phone share it: the host
 * loads the model, puts `root` in its scene, says what the dog does, and calls `update` once per frame.
 *
 * The dog walks in a world of its own and `root` stays where the host put it. The host moves its window (or the
 * scenery) by `groundSpeed`, along `travelDirection`, and the feet then stand still on the screen.
 */
import { Group, Object3D, Quaternion, Vector3 } from 'three';
import { carry, isFront, LEGS, readRig, sideOf, writeBone, type LegName } from './bones.js';
import { bentTrunk, GLIDE, measure, mendLegs, STRETCH, trunkPitch } from './build.js';
import { Feet, type Body } from './feet.js';
import { clamp, smooth, swayAt } from './gait.js';
import { frameAlong, middleJoint } from './ik.js';
import { ACTIONS, blendInto, PICK, SPIN_SECONDS, standing, UP, type ActionName, type Pose, type Stages } from './pose.js';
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
  /**
   * As `setHeading`, but round the short way from where it faces now, whatever was asked before and however often it
   * has spun.
   */
  face(radians: number): void;
  /** Units per second the ground passes under the dog right now. */
  readonly groundSpeed: number;
  readonly travelDirection: number;
  /** Full walking speed. */
  readonly walkSpeed: number;
  /** Full speed of the trot: the `run` action goes this fast by itself. */
  readonly runSpeed: number;
  /**
   * The front of the muzzle, where something is held: +Z of it is where the nose points and X runs across the muzzle.
   * It moves with the head. Put a child on it, or read its place after `update`.
   */
  readonly mouth: Object3D;
  /** How far ahead of `root` the mouth is when `pickup` and `drop` have it at the ground. */
  readonly groundReach: number;
  /** Nose to tail and top of the head, as modelled. `root` is below the middle of that. */
  readonly size: { length: number; height: number };
  /**
   * In action `held`: how fast the hand that holds the dog moves, in units per second to the right, and how high it is
   * over the ground. The dog dangles after it. Close to the ground its feet touch; higher than `grip` it cannot go,
   * and the host has to lift `root`.
   */
  drag(speed: number, height?: number): void;
  /** How high above `root` a dog that hangs free is held, and the lowest a hand gets. */
  readonly grip: { high: number; low: number };
  /** Where the scruff is drawn, in `root`'s axes: what the hand holds. */
  readonly scruff: { x: number; y: number; z: number };
  /** For tests and tools: where a foot's contact point is drawn, in the world the dog walks in, and if it is down. */
  footContact(leg: LegName): { x: number; y: number; z: number; down: boolean };
}

const MAX_HEEL = 1;
/** How high a swinging foot is lifted, as a share of the height of the joint its leg hangs from. */
const LIFT = { front: 0.19, hind: 0.135 };
/** Share of their modelled height below which the hips and shoulders do not go while the feet still have to step. */
const CROUCH = 0.72;
const TURN_SPEED = 3.2;
/** How fast a turn gets faster or slower, in radians per second squared. */
const TURN_GAIN = 45;
const LOOK = { yaw: 1.25, up: -0.55, down: 0.6, chest: 0.16 };
/** How much each tail bone curls, and how much it swings after the body: more to the tip, and each a little later. */
const TAIL_CURL = [0.44, 0.34, 0.26, 0.22, 0.18, 0.16];
const TAIL_SWING = [0.3, 0.26, 0.28, 0.32, 0.36, 0.4];
const TAIL_LAG_SECONDS = 0.05;
/** How much later each tail bone wags than the one before, in radians of the wag. */
const TAIL_WAG_LAG = 0.55;
/** Angle at which the tail of a dog that sits or lies leaves the body. */
const TAIL_ON_FLOOR = -0.25;
const UPRIGHT = new Set<ActionName>(['idle', 'happy', 'bark', 'pant']);
/** What a dog only does once it stands still. */
const SETTLED = new Set<ActionName>(['sit', 'lie', 'beg', 'sulk', 'speak']);
/** In the air. */
const LOOSE = new Set<ActionName>(['held', 'fall']);
const STILL = 0.2;
/** How high over the ground the mouth is when it is put down to it, as a share of the height of the hips. */
const MOUTH_LOW = 0.085;
/** Getting up takes at least this long, whatever comes next. */
const RISE_SECONDS = 0.55;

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
  const hung = new Group();
  const facing = new Group();
  scene.position.sub(middle);
  facing.add(scene);
  const mouth = new Object3D();
  facing.add(mouth);
  hung.add(facing);
  root.add(hung);

  const bones = [rig.trunk, rig.spine, rig.chest, rig.neck, rig.head, ...LEGS.flatMap((leg) => rig.legs[leg]), ...rig.tail];
  const locals = new Map(bones.map((bone) => [bone, { turn: bone.object.quaternion.clone() }]));
  /** Bones that are shifted, not only turned. */
  const shifted = new Set([rig.trunk, legs.frontLeft.top, legs.frontRight.top]);

  const body: Body = { x: 0, z: 0, heading: 0, velocity: { x: 0, z: 0 }, turnRate: 0 };
  const heading = new Spring(0, 1.9, 1);
  let wantedHeading = 0;
  /** Heading that is still to come from a spin. */
  let spun = 0;
  /** Full turns it has made in spins. A heading the host asks for does not unwind them. */
  let turns = 0;
  let asked = 0;
  let travel: { speed: number; direction: number | null } | null = null;
  const pace = new Spring(0, 0.75, 1);
  /** The body leans into a start and back out of a stop. */
  const lean = new Spring(0, 1.3, 0.75);
  let speedBefore = 0;

  /** The last is what it does, over what it did before. A layer that waits comes in once the dog has stopped. */
  let layers: { name: ActionName; t: number; share: number; blend: number; stages?: Stages; waits: boolean }[] = [{ name: 'idle', t: 0, share: 1, blend: 1, waits: false }];
  const walking = { share: 0 };
  const held = { shoulders: 0, hips: 0 };
  const heights = { ...build.stand };
  let hand = 0;
  const grip = { high: 0.67 * build.length, low: 0.85 * build.scruff.y };
  let handHeight = grip.high;
  const dangle = new Spring(0, 1.2, 0.3);
  /** The legs swing after the body. */
  const trail = new Spring(0, 1.5, 0.2);
  /** Landing, the legs give. */
  const squash = new Spring(0, 2.3, 0.5);
  let pose: Pose = ACTIONS.idle.pose(0, build);
  const home = (leg: LegName) => {
    const front = isFront(leg);
    return { x: sideOf(leg) * (front ? pose.frontWidth : pose.hindWidth), z: (front ? pose.frontZ : pose.hindZ) - middle.z };
  };
  const feet = new Feet(gait, body, home, build.trot);
  /** How far the walk has become a trot. */
  let running = 0;
  /** Faster than this, a dog that carries something trots. */
  const TROT_FROM = 1.25 * gait.speed;

  let target: { x: number; y: number; z: number } | null = null;
  const look = { yaw: new Spring(0, 1.5, 0.9), pitch: new Spring(0, 1.5, 0.95), roll: new Spring(0, 1.3, 0.9) };
  const wander = { yaw: 0, pitch: 0, roll: 0, left: 2 + 2 * random(), away: false };
  /** How the tail swings after the body, at its root, and how that was a moment ago: the tip is that far behind. */
  const swing = { yaw: new Spring(0, 1.7, 0.3), lift: new Spring(0, 2, 0.3) };
  let swung: { ago: number; yaw: number; lift: number }[] = [];
  let wagPhase = 0;
  let carried = { yaw: 0, height: 0, rate: 0, climb: 0 };
  let first = true;

  const currentAction = () => layers.at(-1)!.name;

  function setAction(name: ActionName) {
    if (currentAction() === name) return;
    if (name === 'spin') {
      turns += 2 * Math.PI - spun;
      spun = 2 * Math.PI;
    } else if (spun === 2 * Math.PI) {
      // Not begun yet. Once begun, a spin goes all the way round, and sitting down waits for that.
      turns -= spun;
      spun = 0;
    } else if (spun && LOOSE.has(name)) {
      // Nobody spins on in the air: it comes round to the front the short way.
      turns = 2 * Math.PI * Math.round((body.heading - asked) / (2 * Math.PI));
      spun = 0;
      wantedHeading = asked + turns;
    }
    if (LOOSE.has(currentAction()) && !LOOSE.has(name)) squash.velocity = -1.9 * build.hips.y;
    layers = layers.filter(({ waits }) => !waits);
    const waits = SETTLED.has(name) && (spun > 0 || feet.effort > STILL);
    const add = (next: ActionName, waiting: boolean) => {
      const { blend, stages } = ACTIONS[next];
      const rises = SETTLED.has(currentAction()) && !SETTLED.has(next) && !LOOSE.has(next);
      layers.push({ name: next, t: 0, share: 0, blend: rises ? Math.max(blend, RISE_SECONDS) : blend, stages: rises ? UP : stages, waits: waiting });
    };
    if (waits && !UPRIGHT.has(currentAction())) add('idle', false);
    add(name, waits);
  }

  function blendLayers(dt: number) {
    const last = layers.at(-1)!;
    if (last.waits && !spun && feet.effort < STILL && feet.allDown) last.waits = false;
    for (const layer of layers) {
      if (layer.waits) continue;
      layer.t += dt;
      layer.share = Math.min(1, layer.share + dt / layer.blend);
    }
    layers = layers.slice(Math.max(0, layers.map(({ share }) => share).lastIndexOf(1)));
    pose = standing(build);
    layers.forEach(({ name, t, share, stages, waits }, i) => {
      if (waits) return;
      const next = ACTIONS[name].pose(t, build);
      // A dog that is moved or turned walks, whatever it was told.
      if (UPRIGHT.has(name)) blendInto(next, ACTIONS.walk.pose(0, build), 0.8 * clamp(feet.effort, 0, 1));
      blendInto(pose, next, i ? share : 1, stages);
    });
  }

  function moveBody(dt: number) {
    // It gets up before it turns.
    if (spun && (currentAction() !== 'spin' || layers.at(-1)!.share > 0.7)) {
      const turn = Math.min(spun, (2 * Math.PI * dt) / SPIN_SECONDS);
      spun -= turn;
      wantedHeading += turn;
      if (spun < 1e-6) {
        spun = 0;
        if (currentAction() === 'spin') setAction('idle');
      }
    }
    const before = heading.value;
    heading.update(dt, wantedHeading);
    heading.value = clamp(heading.value, before - TURN_SPEED * dt, before + TURN_SPEED * dt);
    if (dt) {
      // Told to go the other way in the middle of a turn, it does not whip round.
      const rate = clamp((heading.value - before) / dt, body.turnRate - TURN_GAIN * dt, body.turnRate + TURN_GAIN * dt);
      heading.value = before + rate * dt;
      if (Math.abs(rate) < Math.abs(heading.velocity) || rate * heading.velocity < 0) heading.velocity = rate;
      body.turnRate = rate;
    }
    body.heading = heading.value;

    const doing = currentAction();
    const auto = pace.update(dt, travel !== null ? 0 : doing === 'walk' || doing === 'carry' ? gait.speed : doing === 'run' ? build.trot.speed : 0);
    const speed = travel ? travel.speed : auto < 0.01 ? 0 : auto;
    const direction = travel?.direction ?? body.heading;
    body.velocity = { x: speed * Math.sin(direction), z: speed * Math.cos(direction) };
    if (dt) lean.update(dt, clamp((speed - speedBefore) / dt / gait.speed / 2.5, -1, 1));
    speedBefore = speed;
    const trots = doing === 'run' || (doing === 'carry' && speed > TROT_FROM);
    running = clamp(running + (trots ? dt : -dt) / 0.3, 0, 1);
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
    const sway = swayAt(feet.phase, running);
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
    const wiggle = pose.hipSway * Math.sin(2 * Math.PI * wagPhase + 0.5);
    const yaw = pose.yaw + g * sway.hipYaw + wiggle;
    const roll = pose.roll + g * sway.hipRoll;
    q.setFromAxisAngle(Y, yaw).multiply(q2.setFromAxisAngle(Z, roll)).multiply(q2.setFromAxisAngle(X, pose.pitch + 0.05 * lean.value));
    hips.sub(turnAbout).applyQuaternion(q).add(turnAbout);
    trunk.turn.copy(q).multiply(q2.setFromAxisAngle(X, pitch));
    trunk.position.subVectors(trunk.restPosition, build.hips).applyQuaternion(trunk.turn).add(hips);
    trunk.position.x += middle.x + pose.x + k * sway.side;
    leaning = pitch + pose.pitch;

    // The front half turns against the back half, in two bones.
    const chestYaw = (pose.chestYaw - 1.5 * wiggle + g * (sway.shoulderYaw - sway.hipYaw) + look.yaw.value * LOOK.chest) / 2;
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
    if (pose.reach > 0) {
      // The neck goes down until the mouth is at the ground.
      const reach = v.subVectors(head.position, neck.position);
      const length = Math.hypot(reach.y, reach.z);
      const height = MOUTH_LOW * build.hips.y - w.copy(build.mouth).applyQuaternion(head.turn).y;
      const down = Math.atan2(reach.y, reach.z) - Math.asin(clamp((height - neck.position.y) / length, -1, 1));
      neck.turn.premultiply(q.setFromAxisAngle(X, down * pose.reach));
      carry(head);
    }
    if (pose.grab > 0) {
      // All of it goes to where the scruff is in the hand.
      const shift = scruffAt(v).sub(w.set(middle.x, handHeight, middle.z)).multiplyScalar(-pose.grab);
      for (const bone of [trunk, spine, chest, neck, head]) bone.position.add(shift);
    }
    if (pose.chin > 0) {
      // The neck goes down until the chin is on the ground.
      const reach = v.subVectors(head.position, neck.position);
      const length = Math.hypot(reach.y, reach.z);
      const down = Math.atan2(reach.y, reach.z) - Math.asin(clamp((build.chin - neck.position.y) / length, -1, 1));
      neck.turn.premultiply(q.setFromAxisAngle(X, down * pose.chin));
      carry(head);
    }
  }

  const scruffAt = (out: Vector3) => out.subVectors(build.scruff, rig.chest.restPosition).applyQuaternion(rig.chest.turn).add(rig.chest.position);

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
      foot.lift * (front ? LIFT.front : LIFT.hind) * (1 + 0.45 * running) * topRest * low,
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
    const raised = front ? pose.paw : 0;
    const [pawY, pawZ, pawPitch] = side > 0 ? [pose.pawLeftY, pose.pawLeftZ, pose.pawLeftPitch] : [pose.pawRightY, pose.pawRightZ, pose.pawRightPitch];
    // The whole shoulder comes up with the paw.
    top.position.y += 0.1 * topRest * raised;
    if (raised > 0) {
      v.set(middle.x + side * pose.pawX, rig.head.position.y + build.headMiddle + pawY, pawZ);
      contact.lerp(v, raised);
      // Round the front on its way, not close past the shoulder, where the elbow would flip.
      contact.z += 0.45 * (leg.upper + leg.lower) * Math.sin(Math.PI * raised);
      yaw *= 1 - raised;
      pitch += (pawPitch - pitch) * raised;
    }

    if (front && pose.lift > 0) {
      // Off the ground in a little hop, the paws hanging back.
      contact.y += pose.lift * topRest;
      contact.z += 0.5 * pose.lift * topRest;
      pitch += 3 * pose.lift;
    }

    if (pose.hang > 0) {
      const kick = 0.02 * Math.sin(2.2 * layers.at(-1)!.t + 2.1 * LEGS.indexOf(name));
      const late = 0.7 * topRest * Math.sin(clamp(trail.value - dangle.value, -0.7, 0.7));
      v.set(top.position.x + 0.03 * side, top.position.y - ((front ? 0.58 : 0.74) + (front ? 0.06 : -0.1) * pose.leap) * topRest, top.position.z + ((front ? 0.3 : 0.14) + (front ? 0.22 : -0.62) * pose.leap) * topRest + kick);
      v.x += late * cos;
      v.z += late * sin;
      v.y = Math.max(v.y, 0);
      contact.lerp(v, pose.hang);
      yaw *= 1 - pose.hang;
      pitch += ((front ? 1.1 : 0.7) * clamp(v.y * 6, 0, 1) - pitch) * pose.hang;
    }

    // The shoulder blade glides with the leg, which is where much of a dog's reach comes from.
    if (front) {
      const reach = clamp(contact.z + leg.toPaw.z + leg.toAnkle.z - top.position.z, -0.5, 0.5);
      top.position.z += GLIDE * reach;
      top.position.y -= 0.12 * Math.abs(reach) * (1 - raised);
    }

    const most = (leg.upper + leg.lower) * STRETCH;
    const loose = Math.min(1, 4 * Math.max(pose.hang, raised));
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
      let [down, up] = [pitch, MAX_HEEL + (pitch - MAX_HEEL) * loose];
      for (let i = 0; i < 12; i++) {
        const half = (down + up) / 2;
        if (ankleAt(half) > most) down = half;
        else up = half;
      }
      const far = ankleAt(up);
      if (loose > 0 && far > most) {
        // Nothing holds it down there any more: it comes along.
        contact.addScaledVector(v.subVectors(top.position, ankle.position), 1 - most / far);
        ankleAt(up);
      }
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
    const sway = swayAt(feet.phase, running);
    const yaw = body.heading + pose.yaw + walking.share * sway.hipYaw;
    const height = pose.y + pose.hips + walking.share * sway.hips * build.hips.y;
    const rate = first || !dt ? 0 : (yaw - carried.yaw) / dt;
    const climb = first || !dt ? 0 : (height - carried.height) / dt;
    if (!first && dt) {
      swing.yaw.velocity -= 0.5 * (rate - carried.rate);
      swing.lift.velocity -= (1.5 / build.hips.y) * (climb - carried.climb);
    }
    carried = { yaw, height, rate, climb };
    // In a turn it trails behind all the way.
    swing.yaw.update(dt, clamp(-0.14 * body.turnRate, -0.4, 0.4));
    swing.lift.update(dt, 0);
    for (const was of swung) was.ago += dt;
    swung.unshift({ ago: 0, yaw: swing.yaw.value, lift: swing.lift.value });
    swung = swung.filter(({ ago }, i) => i < 2 || ago < 0.1 + TAIL_LAG_SECONDS * rig.tail.length);

    // Without the straightening, which each bone gets on its own.
    const bend = new Quaternion().copy(rig.trunk.turn);
    rig.tail.forEach((bone, i) => {
      const before = swungAt(i * TAIL_LAG_SECONDS);
      const share = TAIL_SWING[i]!;
      const wag = pose.tailWag * Math.sin(2 * Math.PI * wagPhase - TAIL_WAG_LAG * i) * (i ? 0.55 : 1);
      const lift = i === 0 ? pose.tailLift + pose.tailFloor * (TAIL_ON_FLOOR - build.tailAngle - leaning) : pose.tailCurl * TAIL_CURL[i]!;
      carry(bone);
      bend.multiply(turned(q, lift + clamp(before.lift, -0.5, 0.5) * share, wag + clamp(before.yaw, -0.8, 0.8) * share, 0));
      bone.turn.copy(bend).multiply(build.tailStraight[i]!);
    });
  }

  function swungAt(ago: number): { yaw: number; lift: number } {
    const after = swung.findIndex((was) => was.ago >= ago);
    if (after < 1) return swung[after < 0 ? swung.length - 1 : 0]!;
    const [a, b] = [swung[after - 1]!, swung[after]!];
    const u = (ago - a.ago) / (b.ago - a.ago || 1);
    return { yaw: a.yaw + (b.yaw - a.yaw) * u, lift: a.lift + (b.lift - a.lift) * u };
  }

  function update(dtSeconds: number) {
    const dt = clamp(dtSeconds, 0, 0.1);
    blendLayers(dt);
    moveBody(dt);
    if (pose.hang === 1) feet.reset(body, home);
    else feet.update(dt, body, home, running);
    // Going down it waits for the feet to get there: a body that lands on legs still under it would fold them double.
    const waiting = (front: boolean) => {
      const [height, rest] = front ? [pose.shoulders, build.shoulders.y] : [pose.hips, build.hips.y];
      const away = Math.max(...LEGS.filter((leg) => isFront(leg) === front).map((leg) => feet.distanceHome(leg, body, home(leg))));
      return Math.max(0, CROUCH * rest - height) * smooth(clamp((away / gait.stride - 0.05) / 0.18, 0, 1));
    };
    const [front, hind] = [waiting(true), waiting(false)];
    // It keeps the body where it is but never lifts it, and lets go as the feet arrive.
    const hold = (now: number, wanted: number, fallen: number) => now + clamp(wanted - now, -2.5 * dt, Math.max(0, fallen));
    held.shoulders = hold(held.shoulders, front, heights.shoulders - pose.shoulders);
    held.hips = hold(held.hips, hind, heights.hips - pose.hips);
    heights.shoulders = pose.shoulders;
    heights.hips = pose.hips;
    pose.shoulders += held.shoulders;
    pose.hips += held.hips;
    pose.y += Math.max(-0.3 * build.hips.y, squash.update(dt, 0)) * (1 - pose.hang);
    const tilt = dangle.update(dt, clamp(-0.11 * hand, -0.42, 0.42) * pose.grab) * pose.grab;
    trail.update(dt, tilt);
    // It swings about the hand.
    hung.rotation.z = tilt;
    hung.position.set(handHeight * Math.sin(tilt), handHeight * (1 - Math.cos(tilt)), 0);
    // Close to the ground the rump cannot hang down all the way.
    pose.hips += pose.grab * 0.75 * (pose.shoulders - pose.hips) * (1 - (handHeight - grip.low) / (grip.high - grip.low));
    walking.share = smooth(clamp(feet.effort, 0, 1));
    moveLook(dt);
    poseTrunk();
    LEGS.forEach(poseLeg);
    poseTail(dt);
    for (const bone of bones) writeBone(bone, locals.get(bone)!, shifted.has(bone));
    facing.rotation.y = body.heading;
    placeMouth();
    first = false;
  }

  function placeMouth() {
    const { head } = rig;
    mouth.position.copy(build.mouth).applyQuaternion(head.turn).add(head.position).sub(middle);
    mouth.quaternion.copy(head.turn);
  }

  // Where the mouth gets to at the ground, found by putting the dog there once.
  pose = ACTIONS.pickup.pose(PICK.down, build);
  poseTrunk();
  placeMouth();
  const groundReach = mouth.position.z;
  update(0);

  return {
    root,
    update,
    setAction,
    get action() {
      return currentAction();
    },
    setHeading(radians, immediately = false) {
      // `spun` is still to come.
      wantedHeading = radians + turns - spun;
      asked = radians;
      if (!immediately) return;
      [turns, spun, wantedHeading] = [0, 0, radians];
      heading.value = radians;
      heading.velocity = 0;
      body.heading = radians;
      feet.reset(body, home);
    },
    face(radians) {
      wantedHeading = nearest(radians, heading.value);
      turns = wantedHeading - radians;
      spun = 0;
      asked = radians;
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
    drag(speed, height = grip.high) {
      hand = speed;
      handHeight = clamp(height, grip.low, grip.high);
    },
    grip,
    get scruff() {
      const at = scruffAt(new Vector3()).sub(middle).applyAxisAngle(Y, body.heading).applyAxisAngle(Z, hung.rotation.z).add(hung.position);
      return { x: at.x, y: at.y, z: at.z };
    },
    walkSpeed: gait.speed,
    runSpeed: build.trot.speed,
    mouth,
    groundReach,
    size: { length: build.length, height: build.height },
    footContact(name) {
      // Read from the drawn bone, so that a leg that cannot reach shows as a slide.
      const { paw, ankle, toPaw } = legs[name];
      const bone = paw ?? ankle;
      bone.object.updateWorldMatrix(true, false);
      facing.worldToLocal(bone.object.getWorldPosition(v));
      v.sub(w.copy(toPaw).applyQuaternion(bone.turn));
      const [sin, cos] = [Math.sin(body.heading), Math.cos(body.heading)];
      const lifted = isFront(name) && pose.lift > 0.005;
      return { x: body.x + v.x * cos + v.z * sin, y: v.y, z: body.z - v.x * sin + v.z * cos, down: feet.feet[name].swing === null && pose.hang === 0 && !lifted };
    },
  };
}

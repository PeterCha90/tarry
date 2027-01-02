/**
 * The owner throws a boomerang, the dog runs after it, picks it up, brings it back and puts it down. All of it in the
 * world of the host, with the ground level at the height of `dog.root`. No camera and no screen.
 */
import { Quaternion, Vector3, type Object3D } from 'three';
import type { Dog3D } from '../dog3d.js';
import { clamp, smooth } from '../gait.js';
import { PICK } from '../pose.js';
import { createBoomerangMesh, disposeProp } from '../props/index.js';
import { GET_UP, inSteps, isDown, lookAtPoint, mouthAt, stepDog, wrap, type Point } from './common.js';

export type FetchPhase = 'flying' | 'chasing' | 'picking' | 'returning' | 'dropping' | 'done' | 'cancelled';

/** How far to the sides and how deep the boomerang may come down. */
export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface FetchOptions {
  /** Where the boomerang leaves the owner's hand. */
  origin: Point;
  /** How it is thrown, in units per second. See `flingThrow`. */
  velocity: Point;
  bounds: Bounds;
  /** Where on the ground the dog puts it down. Below `origin` without it. */
  drop?: { x: number; z: number };
  /** Where the owner's face is: the dog comes back facing it. Three units toward +Z of the drop without it. */
  owner?: Point;
  /** What the dog does at the end. */
  finish?: 'happy' | 'sit';
  /** In units per second squared. Lower floats longer. */
  gravity?: number;
}

export interface Fetch {
  /** The boomerang. Add it to the scene, and take it out when done with. */
  readonly object: Object3D;
  readonly phase: FetchPhase;
  /** Done or cancelled. The host drives the dog again from here on. */
  readonly finished: boolean;
  /** Where it comes down, inside the bounds. */
  readonly landing: Point;
  /** Whether the dog has it. */
  readonly carried: boolean;
  /** Steps the boomerang and the dog: it calls `dog.update` itself and moves `dog.root` over the ground. */
  update(dtSeconds: number): void;
  cancel(): void;
  dispose(): void;
}

export const GRAVITY = 6;
/** The highest it is lifted to clear the dog, above the straight line from the hand to the ground. */
const MOST_APEX = 3;
/** The dog watches this long before it sets off. */
const REACT = 0.3;
/** After it comes down it skids and hops once: how far, how high and how long. */
const SKID = { far: 0.25, high: 0.14, seconds: 0.35 };
/** How much its spinning face is tipped toward +Z, so that it is not seen edge on. */
const TILT = 0.6;
/** How fast a running dog sets off and pulls up, in units per second squared. */
const GAIN = 6;
const BRAKE = 5;
/** Bringing it back it takes it a little easier: still a trot. */
const CARRY_PACE = 0.82;
/** Taking hold and letting go, the boomerang goes over in this long. */
const HANDOVER = 0.1;
/** It does not run for ever after a place it cannot settle on. */
const PATIENCE = 20;

const Y = new Vector3(0, 1, 0);
const X = new Vector3(1, 0, 0);

export function createFetch(dog: Dog3D, options: FetchOptions): Fetch {
  const { origin, velocity, bounds, finish = 'happy', gravity = GRAVITY } = options;
  const size = dog.root.scale.x;
  const ground = dog.root.position.y;
  const prop = createBoomerangMesh(dog.size.length);
  const { object } = prop;
  object.scale.setScalar(size);
  const middle = prop.middle.clone().multiplyScalar(size);
  const rest = ground + prop.halfThickness * size;
  /** How far ahead of the middle of the dog its mouth takes hold. */
  const reach = dog.groundReach * size;

  const drop = options.drop ?? origin;
  const owner = options.owner ?? { x: drop.x, y: ground + 1.6 * dog.size.height * size, z: drop.z + 3 };
  const ahead = new Vector3(owner.x - drop.x, 0, owner.z - drop.z);
  if (ahead.lengthSq() < 1e-6) ahead.set(0, 0, 1);
  ahead.normalize();

  // Where it would come down, thrown like a stone, and that brought inside the bounds.
  const up = velocity.y;
  const high = Math.max(0, origin.y - rest);
  const air = (up + Math.sqrt(Math.max(0, up * up + 2 * gravity * high))) / gravity;
  const inside = (x: number, z: number) => new Vector3(clamp(x, bounds.minX, bounds.maxX), rest, clamp(z, bounds.minZ, bounds.maxZ));
  let landing = inside(origin.x + velocity.x * air, origin.z + velocity.z * air);
  // Not under the dog's own chin: it could not get its mouth to it.
  const start = dog.root.position.clone();
  const apart = (p: Vector3) => Math.hypot(p.x - start.x, p.z - start.z);
  const least = 1.6 * reach;
  if (apart(landing) < least) {
    const away = apart(landing) > 1e-3 ? [(landing.x - start.x) / apart(landing), (landing.z - start.z) / apart(landing)] : [0, -1];
    const tries = [away, [0, -1], [1, 0], [-1, 0], [0, 1]].map(([x, z]) => inside(start.x + x! * least, start.z + z! * least));
    landing = tries.find((p) => apart(p) >= 0.99 * least) ?? tries.reduce((a, b) => (apart(b) > apart(a) ? b : a));
  }

  const flight = clamp(air, 0.8, 1.8);
  let apex = clamp((Math.max(0, up) ** 2) / (2 * gravity), 0.45, 2.2);
  const line = new Vector3(landing.x - origin.x, 0, landing.z - origin.z);
  const distance = line.length();
  line.divideScalar(distance || 1);
  /** Where it first touches. */
  const touch = landing.clone().addScaledVector(line, -Math.min(SKID.far * size, distance / 2));
  // It bows out to the side it was thrown to, as far as the bounds let its middle go.
  const across = new Vector3(-line.z, 0, line.x);
  let curve = Math.min(0.16 * distance, 0.8) * (velocity.x < 0 ? -1 : 1);
  const halfway = (origin.x + touch.x) / 2;
  const out = halfway + curve * across.x;
  if (Math.abs(curve * across.x) > 1e-6) curve *= clamp((clamp(out, bounds.minX, bounds.maxX) - halfway) / (curve * across.x), 0, 1);

  /** How far along its way it is, and where its middle line is then, without its height. */
  const along = (u: number) => 1 - (1 - u) ** 1.25;
  const course = (u: number, out: Vector3) =>
    out
      .set(origin.x + (touch.x - origin.x) * along(u), 0, origin.z + (touch.z - origin.z) * along(u))
      .addScaledVector(across, curve * Math.sin(Math.PI * along(u)));
  // Thrown past the dog it goes over its head, not through it.
  const over = ground + dog.size.height * size + 0.55 * size;
  const spot = new Vector3();
  for (let u = 0.08; u < 0.93; u += 0.02) {
    course(u, spot);
    if (Math.hypot(spot.x - start.x, spot.z - start.z) > 0.6 * dog.size.length * size) continue;
    apex = Math.max(apex, Math.min(MOST_APEX, (over - (origin.y + (rest - origin.y) * u)) / (4 * u * (1 - u))));
  }

  /** It ends lying as the dog will take it: the bend away from where the dog comes from. */
  const lie = Math.atan2(landing.x - start.x, landing.z - start.z);
  const lying = new Quaternion().setFromAxisAngle(Y, lie);
  const turns = 2 * Math.PI * Math.round(2.6 * (flight + SKID.seconds));

  const react = isDown(dog) ? GET_UP : REACT;
  let phase: FetchPhase = 'flying';
  let t = 0;
  let thrown = 0;
  let speed = 0;
  let carried = false;
  /** Where it was and how it lay when it changed hands. */
  const from = { position: new Vector3(), quaternion: new Quaternion() };
  const dropped = new Quaternion();
  const mouth = new Vector3();
  const mouthTurn = new Quaternion();
  const q = new Quaternion();
  const tip = new Quaternion();
  const v = new Vector3();

  const enter = (next: FetchPhase) => {
    phase = next;
    t = 0;
  };
  const landed = () => thrown >= flight + SKID.seconds;

  /** Where the boomerang is on its way. */
  function fly() {
    const time = Math.min(thrown, flight + SKID.seconds);
    const w = clamp((time - flight) / SKID.seconds, 0, 1);
    const at = v;
    if (time < flight) {
      const u = time / flight;
      course(u, at);
      at.y = origin.y + (rest - origin.y) * u + apex * 4 * u * (1 - u);
    } else {
      at.lerpVectors(touch, landing, 1 - (1 - w) ** 2);
      at.y = rest + SKID.high * size * Math.sin(Math.PI * w);
    }
    const spin = lie - turns * (1 - time / (flight + SKID.seconds)) ** 1.4;
    q.setFromAxisAngle(X, TILT * (1 - w)).multiply(tip.setFromAxisAngle(Y, spin));
    // It spins about its middle, and comes to lie with its origin at the landing place.
    object.position.copy(middle).applyQuaternion(lying).add(at).sub(v.copy(middle).applyQuaternion(q));
    object.quaternion.copy(q);
  }

  /**
   * Runs toward `aim`, with `left` still to go. The dog turns first where it has to: it does not run far off its
   * nose.
   */
  function run(dt: number, aim: { x: number; z: number }, left: number, most: number) {
    const { position } = dog.root;
    const bearing = Math.atan2(aim.x - position.x, aim.z - position.z);
    dog.face(bearing);
    const off = Math.abs(wrap(bearing - dog.heading));
    const wanted = Math.min(most, Math.sqrt(2 * BRAKE * size * Math.max(0, left))) * (off > 1.3 ? 0 : Math.cos(off) ** 2);
    speed = clamp(wanted, speed - 2 * BRAKE * size * dt, speed + GAIN * size * dt);
    dog.setTravel(speed / size);
    return off;
  }

  const stop = () => {
    speed = 0;
    dog.setTravel(0);
  };

  /** What the dog is told, from where things are. */
  function direct(dt: number) {
    const { position } = dog.root;
    if (phase === 'flying' || phase === 'chasing') {
      if (thrown < react) {
        dog.setAction('idle');
        stop();
        lookAtPoint(dog, object.position);
        return;
      }
      const away = Math.hypot(landing.x - position.x, landing.z - position.z);
      const left = away - reach;
      const bearing = Math.atan2(landing.x - position.x, landing.z - position.z);
      const off = Math.abs(wrap(bearing - dog.heading));
      lookAtPoint(dog, object.position);
      if (Math.abs(left) < 0.05 * size && off < 0.1) {
        stop();
        dog.setAction('idle');
        if (phase === 'chasing') {
          dog.setAction('pickup');
          enter('picking');
        }
      } else if (left < -0.04 * size) {
        // Too near to get the mouth down to it: back off.
        dog.face(bearing);
        speed = off < 0.4 ? 0.5 * dog.walkSpeed * size : 0;
        dog.setAction('walk');
        dog.setTravel(speed / size, dog.heading + Math.PI);
      } else {
        dog.setAction('run');
        run(dt, landing, left, dog.runSpeed * size);
      }
      if (t > PATIENCE) {
        dog.setAction('pickup');
        enter('picking');
      }
    } else if (phase === 'picking') {
      stop();
      lookAtPoint(dog, landing);
    } else if (phase === 'returning') {
      const stand = v.set(drop.x - ahead.x * reach, 0, drop.z - ahead.z * reach);
      const left = Math.hypot(stand.x - position.x, stand.z - position.z);
      lookAtPoint(dog, owner);
      if (left > 0.09 * size && t < PATIENCE) {
        // It swings in from behind, so that it arrives facing the owner.
        const lead = Math.min(0.6 * left, 1.4 * size);
        run(dt, { x: stand.x - ahead.x * lead, z: stand.z - ahead.z * lead }, left, CARRY_PACE * dog.runSpeed * size);
      } else {
        stop();
        const bearing = Math.atan2(ahead.x, ahead.z);
        dog.face(bearing);
        if (Math.abs(wrap(bearing - dog.heading)) < 0.08) {
          dog.setAction('drop');
          enter('dropping');
        }
      }
    } else if (phase === 'dropping') {
      stop();
      lookAtPoint(dog, owner);
    }
  }

  function step(dt: number) {
    t += dt;
    thrown += dt;
    if (phase === 'flying' && landed()) phase = 'chasing';
    direct(dt);
    stepDog(dog, dt);
    mouthAt(dog, mouth, mouthTurn);

    if (phase === 'flying' || phase === 'chasing') return fly();
    if (phase === 'picking') {
      if (!carried) fly();
      if (!carried && t >= PICK.down) {
        carried = true;
        from.position.copy(object.position);
        from.quaternion.copy(object.quaternion);
      }
      if (t >= PICK.down + PICK.hold + PICK.rise) {
        dog.setAction('carry');
        enter('returning');
      }
    }
    if (carried) {
      const u = phase === 'picking' ? smooth(clamp((t - PICK.down) / HANDOVER, 0, 1)) : 1;
      object.position.lerpVectors(from.position, mouth, u);
      object.quaternion.slerpQuaternions(from.quaternion, mouthTurn, u);
    }
    if (phase === 'dropping') {
      if (carried && t >= PICK.down) {
        carried = false;
        from.position.copy(object.position);
        from.quaternion.copy(object.quaternion);
        dropped.setFromAxisAngle(Y, dog.heading);
      }
      if (!carried && t >= PICK.down) {
        const u = smooth(clamp((t - PICK.down) / HANDOVER, 0, 1));
        object.position.set(from.position.x, from.position.y + (rest - from.position.y) * u, from.position.z);
        object.quaternion.slerpQuaternions(from.quaternion, dropped, u);
      }
      if (t >= PICK.down + PICK.hold + PICK.rise) {
        dog.setAction(finish);
        dog.setTravel(null);
        lookAtPoint(dog, owner);
        enter('done');
      }
    }
  }

  const finished = () => phase === 'done' || phase === 'cancelled';
  fly();

  return {
    object,
    landing: { x: landing.x, y: landing.y, z: landing.z },
    get phase() {
      return phase;
    },
    get finished() {
      return finished();
    },
    get carried() {
      return carried;
    },
    update(dtSeconds) {
      inSteps(dtSeconds, (dt) => {
        if (!finished()) step(dt);
      });
    },
    cancel() {
      if (finished()) return;
      carried = false;
      object.visible = false;
      dog.setAction('idle');
      dog.setTravel(null);
      dog.lookAt(null);
      enter('cancelled');
    },
    dispose: () => disposeProp(object),
  };
}

/** A treat thrown to the dog, which catches it out of the air, chews it and is happy. */
import { Quaternion, Vector3, type Object3D } from 'three';
import type { Dog3D } from '../dog3d.js';
import { clamp, smooth } from '../gait.js';
import { CATCH, CHEW } from '../pose.js';
import { createTreatMesh, disposeProp } from '../props/index.js';
import { GET_UP, inSteps, isDown, lookAtPoint, mouthAt, stepDog, wrap, type Point } from './common.js';

export type TreatPhase = 'ready' | 'flying' | 'chewing' | 'happy' | 'done' | 'cancelled';

export interface TreatTossOptions {
  /** Where the owner's hand is. The treat starts there. */
  from: Point;
  /** Where the owner's face is, which the happy dog looks at. `from` without it. */
  owner?: Point;
}

export interface TreatToss {
  /** The treat. Add it to the scene, and take it out when done with. */
  readonly object: Object3D;
  readonly phase: TreatPhase;
  /** Done or cancelled. The host drives the dog again from here on. */
  readonly finished: boolean;
  /** Steps the treat and the dog: it calls `dog.update` itself, and moves nothing else of the dog. */
  update(dtSeconds: number): void;
  cancel(): void;
  dispose(): void;
}

/** The dog first turns to the hand: at least this long, and it gives up waiting after the second. */
const READY = { least: 0.3, most: 2.5 };
/** How far above the straight line the treat flies, at least, in lengths of the dog. */
const ARC = 0.42;
/** The treat is seen in the mouth this long. */
const IN_MOUTH = 0.14;
/** Chewing starts this long after the snap. */
const SWALLOW = 0.16;
const HAPPY_SECONDS = 1.4;

export function createTreatToss(dog: Dog3D, { from, owner = from }: TreatTossOptions): TreatToss {
  const object = createTreatMesh(dog.size.length);
  const size = dog.root.scale.x;
  object.scale.setScalar(size);
  const start = new Vector3(from.x, from.y, from.z);
  object.position.copy(start);

  const least = isDown(dog) ? GET_UP : READY.least;
  let phase: TreatPhase = 'ready';
  let t = 0;
  const mouth = new Vector3();
  const turn = new Quaternion();
  /** Where the catch is expected. */
  const meet = new Vector3();
  const spin = new Quaternion();
  const X = new Vector3(1, 0, 0);

  const enter = (next: TreatPhase) => {
    phase = next;
    t = 0;
  };

  function step(dt: number) {
    t += dt;
    const { position } = dog.root;
    const bearing = Math.atan2(start.x - position.x, start.z - position.z);

    if (phase === 'ready') {
      dog.setAction('idle');
      dog.setTravel(0);
      dog.face(bearing);
      lookAtPoint(dog, start);
    } else if (phase === 'flying') lookAtPoint(dog, object.position);
    else lookAtPoint(dog, owner);
    stepDog(dog, dt);
    mouthAt(dog, mouth, turn);

    if (phase === 'ready') {
      if ((t >= least && Math.abs(wrap(bearing - dog.heading)) < 0.08) || t >= READY.most) {
        dog.setAction('catch');
        // Up and forward of where the mouth is now, by about what the snap adds.
        meet.copy(mouth);
        meet.y += 0.14 * dog.size.height * size;
        meet.x += 0.05 * dog.size.length * size * Math.sin(dog.heading);
        meet.z += 0.05 * dog.size.length * size * Math.cos(dog.heading);
        enter('flying');
      }
    } else if (phase === 'flying') {
      const u = Math.min(1, t / CATCH.peak);
      // Near the end it goes for the mouth itself, wherever that has got to.
      const end = meet.clone().lerp(mouth, smooth(clamp((u - 0.6) / 0.4, 0, 1)));
      object.position.lerpVectors(start, end, u);
      object.position.y += ARC * dog.size.length * size * 4 * u * (1 - u);
      object.quaternion.copy(turn).multiply(spin.setFromAxisAngle(X, -2 * Math.PI * 2 * (1 - u)));
      if (t >= CATCH.peak - 1e-6) {
        object.position.copy(mouth);
        enter('chewing');
      }
    } else if (phase === 'chewing') {
      object.position.copy(mouth);
      object.quaternion.copy(turn);
      object.visible = t < IN_MOUTH;
      if (t >= SWALLOW) dog.setAction('chew');
      if (t >= SWALLOW + CHEW.seconds) {
        dog.setAction('happy');
        enter('happy');
      }
    } else if (phase === 'happy' && t >= HAPPY_SECONDS) {
      dog.setAction('idle');
      dog.setTravel(null);
      enter('done');
    }
  }

  const finished = () => phase === 'done' || phase === 'cancelled';

  return {
    object,
    get phase() {
      return phase;
    },
    get finished() {
      return finished();
    },
    update(dtSeconds) {
      inSteps(dtSeconds, (dt) => {
        if (!finished()) step(dt);
      });
    },
    cancel() {
      if (finished()) return;
      object.visible = false;
      dog.setAction('idle');
      dog.setTravel(null);
      dog.lookAt(null);
      enter('cancelled');
    },
    dispose: () => disposeProp(object),
  };
}

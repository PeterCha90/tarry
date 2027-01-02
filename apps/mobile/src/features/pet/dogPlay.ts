/**
 * The two play actions over the dog's idle round: a treat that is tossed and caught, and a boomerang that is
 * thrown and fetched. One per drawing: its `update` is the only thing that moves the dog, so the round never runs
 * while a sequence does. No React and no GL in here.
 */
import {
  createBoomerangMesh,
  createFetch,
  createTreatToss,
  disposeProp,
  flingThrow,
  type Dog3D,
  type Fetch,
  type TreatToss,
} from '@tarry/pet/dog3d';
import { Vector3, type Object3D, type PerspectiveCamera, type Scene } from 'three';
import { createDogShow, type Command, type Step } from './dogShow';
import { framePlay, playField } from './playCamera';

/** A flick slower than this (points per second), or not upward, does not throw. */
export const FLICK_LEAST = 300;
/**
 * What `flingThrow` is told a world unit measures. More than the dog's own 38 points, so that flicks of different
 * strength land at different distances: at 38 nearly every one is a full throw.
 */
export const FLICK_POINTS_PER_UNIT = 85;

export const isFlick = (vx: number, vy: number) => vy < 0 && Math.hypot(vx, vy) >= FLICK_LEAST;

/** `fetched`: a throw has been brought back. `left`: play mode is over and the picture may shrink. */
export type PlayEvent = 'fetched' | 'left';

/** Seconds the camera takes into play mode and out of it. */
const ZOOM = 0.6;
/** How long the dog stays happy after a fetch before its round takes over. */
const GLAD = 1.4;
/** Walking back to the walk's line it does not take longer than this. */
const HOME_MOST = 3;
/** How far a finger takes the waiting boomerang along, in world units. */
const DRIFT = 0.8;
/** Where the hand is that tosses a treat: to the side of the dog, and toward the viewer. */
const HAND = { aside: 1.4, high: 0.5, near: 2.5 };

interface Options {
  dog: Dog3D;
  scene: Scene;
  /** The host's own camera, used unchanged outside play mode. */
  camera: PerspectiveCamera;
  reach: number;
  /** The picture the host's camera was made for, in points. */
  base: { width: number; height: number };
  onStep?: (step: Step) => void;
  onEvent?: (event: PlayEvent) => void;
}

interface Prop {
  object: Object3D;
  dispose(): void;
}

export type DogPlay = ReturnType<typeof createDogPlay>;

export function createDogPlay({ dog, scene, camera, reach, base, onStep, onEvent }: Options) {
  const view = camera.clone();
  /** What the idle dog looks at: the camera in use. */
  const owner = new Vector3().copy(camera.position);
  const round = () => createDogShow(dog, owner, reach, onStep);
  let show = round();
  const ground = dog.root.position.y;
  let size = { ...base };

  let mode: 'home' | 'play' | 'leaving' = 'home';
  /** How far the camera is into play mode. */
  let zoom = 0;
  let toss: TreatToss | null = null;
  let fetch: Fetch | null = null;
  /** The boomerang that waits to be thrown, and where. */
  let lying: Prop | null = null;
  const lyingAt = new Vector3();
  let held = false;
  let glad = 0;
  let homing = 0;

  const field = () => playField(dog.size, size.width, size.height);
  const restart = () => {
    glad = 0;
    show = round();
  };

  function remove(prop: Prop) {
    scene.remove(prop.object);
    prop.dispose();
  }

  function clearBoomerang() {
    if (fetch && fetch !== lying) {
      fetch.cancel();
      remove(fetch);
    }
    if (lying) remove(lying);
    fetch = null;
    lying = null;
    held = false;
  }

  /** Puts a boomerang where the next throw starts. */
  function lay() {
    const mesh = createBoomerangMesh(dog.size.length);
    const scale = dog.root.scale.x;
    mesh.object.scale.setScalar(scale);
    lyingAt.set(0, ground + 0.25 * scale, field().restZ);
    mesh.object.position.copy(lyingAt);
    mesh.object.rotation.x = 0.6;
    lying = { object: mesh.object, dispose: () => disposeProp(mesh.object) };
    scene.add(mesh.object);
  }

  /** Stops what is under way. In play mode it stays in play mode, the boomerang back in its place. */
  function cancel() {
    if (toss) {
      toss.cancel();
      remove(toss);
      toss = null;
      restart();
    }
    if (fetch && !fetch.finished) {
      clearBoomerang();
      restart();
    }
  }

  function toHome() {
    mode = 'home';
    zoom = 0;
    dog.root.position.z = 0;
    dog.setTravel(null);
    restart();
    onEvent?.('left');
  }

  /** Runs the dog back to the walk's line. True when it is there. */
  function walkHome(dt: number): boolean {
    const { position } = dog.root;
    homing += dt;
    if (Math.abs(position.z) < 0.05 || homing > HOME_MOST) {
      position.z = 0;
      dog.setTravel(0);
      dog.setAction('idle');
      dog.face(0);
      dog.update(dt);
      return true;
    }
    const bearing = position.z > 0 ? Math.PI : 0;
    dog.setAction('run');
    dog.face(bearing);
    // it turns before it runs
    const off = Math.abs(bearing - dog.heading - 2 * Math.PI * Math.round((bearing - dog.heading) / (2 * Math.PI)));
    dog.setTravel(off < 1 ? dog.runSpeed : 0);
    dog.update(dt);
    const before = position.z;
    position.z += dog.groundSpeed * dog.root.scale.x * Math.cos(dog.travelDirection) * dt;
    if (before * position.z < 0) position.z = 0;
    return false;
  }

  const ready = () => mode === 'play' && !!lying && (!fetch || fetch.finished);

  return {
    /** Tosses a treat to the dog. False when it cannot now: not while one is still in the air. */
    toss(): boolean {
      // once caught, the chewing gives way to the next one
      if (mode !== 'home' || toss?.phase === 'ready' || toss?.phase === 'flying') return false;
      cancel();
      const { position } = dog.root;
      // from the side the picture has more room on
      const side = position.x > 0 ? -1 : 1;
      toss = createTreatToss(dog, {
        from: { x: position.x + side * HAND.aside, y: ground + HAND.high, z: HAND.near },
        owner: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      });
      scene.add(toss.object);
      return true;
    },
    enterPlay(): boolean {
      if (mode !== 'home') return false;
      cancel();
      mode = 'play';
      restart();
      return true;
    },
    /** Out of play mode: the dog runs back to the walk's line, or is put there at once. */
    leavePlay(immediately = false) {
      if (mode === 'home') return;
      clearBoomerang();
      glad = 0;
      homing = 0;
      mode = 'leaving';
      if (immediately) toHome();
    },
    /** A finger has the waiting boomerang and has moved it this far (points). */
    hold(dx: number, dy: number) {
      if (!ready()) return;
      held = true;
      const per = field().pointsPerUnit;
      const clamp = (v: number) => Math.min(DRIFT, Math.max(-DRIFT, v / per));
      lying!.object.position.set(lyingAt.x + clamp(dx), lyingAt.y, lyingAt.z + clamp(dy));
    },
    /** The finger lets go at this speed (points per second, y down). True when that throws. */
    release(vx: number, vy: number): boolean {
      held = false;
      if (!ready() || !isFlick(vx, vy)) return false;
      const { x, z } = lying!.object.position;
      const origin = { x, y: ground + 0.3 * dog.root.scale.x, z };
      const { bounds, restZ } = field();
      const velocity = flingThrow({ x: vx, y: vy }, { pointsPerUnit: FLICK_POINTS_PER_UNIT });
      remove(lying!);
      lying = null;
      glad = 0;
      fetch = createFetch(dog, { origin, velocity, bounds, drop: { x: 0, z: restZ }, owner: { x: view.position.x, y: view.position.y, z: view.position.z } });
      scene.add(fetch.object);
      return true;
    },
    cancel,
    /** A treat is on its way or being eaten, or it is play mode, into it or out of it. */
    busy: () => mode !== 'home' || toss !== null,
    /** Steps the dog and what is thrown, and says which camera sees it in a picture of this size. */
    update(dtSeconds: number, picture: { width: number; height: number }, command: Command): PerspectiveCamera {
      const dt = Math.min(0.1, Math.max(0, dtSeconds || 0));
      size = picture;
      if (mode === 'play') {
        zoom = Math.min(1, zoom + dt / ZOOM);
        if (zoom === 1 && !lying && !fetch) lay();
      }
      // the camera follows once the dog is back: nearer the viewer it would be cut off at the lower edge
      if (mode === 'leaving' && dog.root.position.z === 0) zoom = Math.max(0, zoom - dt / ZOOM);

      if (toss) {
        toss.update(dt);
        if (toss.finished) {
          remove(toss);
          toss = null;
          restart();
        }
      } else if (fetch && !fetch.finished) {
        fetch.update(dt);
        if (fetch.phase === 'done') {
          lying = fetch;
          lyingAt.copy(fetch.object.position);
          glad = GLAD;
          onEvent?.('fetched');
        }
      } else if (mode === 'leaving') {
        if (walkHome(dt) && zoom === 0) toHome();
      } else if (glad > 0) {
        glad -= dt;
        dog.update(dt);
        if (glad <= 0) restart();
      } else {
        show.set(mode === 'play' ? 'idle' : command);
        show.update(dt);
      }

      // let go without a throw, it settles back
      if (!held && lying && ready()) lying.object.position.lerp(lyingAt, Math.min(1, dt * 12));

      const own = mode === 'home' && Math.abs(size.height - base.height) < 1;
      if (!own) framePlay(view, camera, base.height, dog.size, size.width, size.height, zoom);
      const used = own ? camera : view;
      owner.copy(used.position);
      return used;
    },
    /** The drawing goes away: nothing thrown stays. */
    dispose() {
      cancel();
      clearBoomerang();
      mode = 'home';
      zoom = 0;
    },
  };
}

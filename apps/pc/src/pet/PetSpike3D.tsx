/**
 * Development only: the 3D dog in its small window. `life` says where it is and what it does; here it gets its
 * senses (the pointer, other apps' windows, the owner's hand), and the window and the model follow. Holding it, or
 * the right button, opens the menu; `playHost` runs what is chosen there, in a window grown for it.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  createBoomerangMesh,
  createFetch,
  createTreatToss,
  disposeProp,
  type ActionName,
  type BoomerangMesh,
  type Dog3D,
} from '@tarry/pet/dog3d';
import type { Object3D } from 'three';
import { startAttention, startTurned, stepAttention, stepTurned } from './attention';
import { isThere, isWalking } from './behavior3d';
import { isDrag, readPlace, writePlace, type Point } from './carry';
import { createClickThrough } from './clickThrough';
import { createContainment } from './contain';
import type { DogModel } from './dogModels';
import { dogView } from './dogView';
import { growthScale, growthStage } from './growth';
import { heightOver, heldUp, moveHand, notify, placeOf, played, press, release, seeWindows, show, startLife, stepLife, type Life, type World } from './life';
import type { Mood } from './mind';
import { watchWindows } from './otherWindows';
import { currentPerch, type Rect } from './perch';
import { Pet3DCanvas, type DogRig } from './Pet3DCanvas';
import { PetMenu } from './PetMenu';
import { onPetNotify } from './petNotify';
import { createPetWindow } from './petWindow';
import { createWindowPlacer } from './placeWindow';
import { createPlayHost } from './playHost';
import { watchPointer } from './pointer';
import { stepPress, type Press, type PressEvent } from './press';
import {
  flickOf,
  floorRange,
  MENU,
  menuFrame,
  smallView,
  STAGE_BACK,
  stageFrame,
  stageViewFor,
  takesPointer,
  throwBounds,
  throwOf,
  type Circle,
  type Frame,
  type Sample,
} from './stage';
import { ADULT_WIDTH, MAX_STEP } from './walker';
import type { WorkArea } from './workArea';

/** The window is a square this wide (see `pet_spike_open`). */
const SIZE = ADULT_WIDTH;
const PLACE_KEY = 'tarry.pet.place';
/** So many of its widths over the ground its shadow is gone. */
const SHADOW_HEIGHT = 0.5;
/** In these it may turn its body to look at something. */
const TURNS = new Set<Mood>(['resting', 'happy']);
/** The row of the canvas the paws of a dog that walks by stand on. The same for every model. */
const FEET = Math.round(dogView(SIZE, 1).rowOf(0)) + 3;
/** The camera goes back for the stage, and comes forward again, in this long. */
const BACK_SECONDS = 0.4;
/** How near the pointer has to be to take the boomerang, in px. */
const GRAB = 40;
/** The boomerang waits this high, in units, a little before the place the dog puts it down. */
const WAITS_AT = 0.32;
/** Tipped this far toward the viewer while it waits and is held, so that it is not seen edge on. */
const TIPPED = 1.15;

const CSS = `
.pet-canvas { display: block; position: fixed; bottom: 0; left: var(--small-left, 0px); }
@media (min-width: ${SIZE + 1}px) { .pet-canvas { left: var(--wide-left, 0px); } }
`;

const save = (life: Life, world: World, width: number) => localStorage.setItem(PLACE_KEY, writePlace(placeOf(life, world, width)));

/** Two frames of the page, or a moment where there are none. */
const painted = () =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 120);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      }),
    );
  });

type Boomerang = BoomerangMesh & { dispose(): void };

/** Where the middle of the boomerang is seen on the canvas. */
function seenAt(rig: DogRig, boomerang: BoomerangMesh) {
  boomerang.object.updateMatrixWorld();
  return rig.project(boomerang.middle.clone().applyMatrix4(boomerang.object.matrixWorld));
}

/** Puts the middle of the boomerang at a point. */
function holdAt(boomerang: BoomerangMesh, at: { x: number; y: number; z: number }) {
  const middle = boomerang.middle.clone().multiply(boomerang.object.scale).applyQuaternion(boomerang.object.quaternion);
  boomerang.object.position.set(at.x, at.y, at.z).sub(middle);
}

const screenSize = () => `${window.screen.width}x${window.screen.height}+${window.screen.availWidth}x${window.screen.availHeight}`;

export function PetSpike3D({ area, cycle, model }: { area: WorkArea; cycle: boolean; model: DogModel }) {
  const [placer] = useState(createWindowPlacer);
  const [clickThrough] = useState(createClickThrough);
  /** What to do when the window cannot be changed, once there is something to do it with. */
  const windowFailed = useRef<() => void>(() => {});
  const [petWindow] = useState(() =>
    createPetWindow({
      setFrame: (frame) => invoke('pet_spike_frame', { ...frame }),
      shift(smallLeft, wideLeft) {
        document.documentElement.style.setProperty('--small-left', `${smallLeft}px`);
        document.documentElement.style.setProperty('--wide-left', `${wideLeft}px`);
      },
      painted,
      failed(e) {
        console.error('cannot change the size of the pet window', e);
        windowFailed.current();
      },
    }),
  );
  const [cursor, setCursor] = useState('default');
  const [menu, setMenu] = useState<{ left: number } | null>(null);
  const pointer = useRef<ReturnType<typeof watchPointer> | null>(null);
  const rig = useRef<DogRig | null>(null);
  const [initial] = useState(() => ({
    // On the floor the window is at the very bottom.
    world: { area, floorY: area.y + area.height - SIZE + FEET, windows: [] } as World,
    /** Not before it is known what windows there are: it may have been put on one. */
    life: null as Life | null,
    width: SIZE,
    attention: startAttention(),
    turned: startTurned(),
    pointerWas: null as Point | null,
    action: null as ActionName | null,
    started: false,
    /** It was put somewhere and has not arrived yet. */
    put: false,
    seconds: 0,
    /** A press on the dog that may still open the menu, and where the pointer went down. */
    press: null as Press,
    /** The menu's place in the window it was grown into. */
    menu: null as Frame | null,
    /** The wide window of a sequence, while there is one. */
    stage: null as Frame | null,
    /** The one the canvas shows. */
    drawn: null as Frame | null,
    /** How far back the camera is, and where it is going. */
    back: 1,
    backTo: 1,
    /** The window is to be made small once the camera is back. */
    leaving: false,
    /** What the pointer did with the boomerang in hand. */
    samples: [] as Sample[],
    /** A notification that came while it played. */
    called: false,
    screen: screenSize(),
    waited: false,
  }));
  const state = useRef(initial);

  /** The dog's own window: where it is, or where it would be. */
  const smallFrame = useCallback((): Frame => {
    const life = state.current.life!;
    return { x: Math.round(life.at.x + life.lag.x - SIZE / 2), y: Math.round(life.at.y + life.lag.y - FEET), width: SIZE, height: SIZE };
  }, []);
  const floor = useCallback(() => {
    const s = state.current;
    return floorRange(s.life!.perch, s.world.area, s.width);
  }, []);
  /** Screen px per unit of the dog's world, where the dog stands. */
  const pointsPerUnit = () => {
    const r = rig.current!;
    return r.project({ x: 1, y: 0, z: 0 }).x - r.project({ x: 0, y: 0, z: 0 }).x;
  };
  /** The screen coordinates of the canvas' top left. */
  const canvasOrigin = useCallback((): Point => {
    if (!petWindow.grown) {
      const small = smallFrame();
      return { x: small.x, y: small.y };
    }
    const { grown, canvasX } = petWindow;
    const height = state.current.drawn?.height ?? SIZE;
    return { x: canvasX, y: grown.y + grown.height - height };
  }, [petWindow, smallFrame]);

  /** Makes the window small, with the dog where it is on the screen now. */
  const shrink = useCallback(() => {
    const s = state.current;
    const r = rig.current;
    s.leaving = false;
    if (!r || !s.life) return;
    const { position } = r.dog.root;
    // Where the dog has got to on the stage, if the canvas got as far as showing one.
    if (s.drawn) {
      s.life = played(s.life, s.drawn.x + r.project({ x: position.x, y: 0, z: 0 }).x, Math.random);
      save(s.life, s.world, s.width);
      s.action = null;
    }
    s.stage = null;
    s.back = s.backTo = 1;
    void petWindow.shrink(smallFrame(), () => {
      position.set(0, position.y, 0);
      s.drawn = null;
      r.setView(smallView(SIZE));
      placer.forget();
    });
  }, [petWindow, placer, smallFrame]);

  const [host] = useState(() => {
    const prop = (): BoomerangMesh => {
      const { dog } = rig.current!;
      const boomerang = createBoomerangMesh(dog.size.length);
      boomerang.object.scale.setScalar(dog.root.scale.x);
      boomerang.object.rotation.x = TIPPED;
      return boomerang;
    };
    /** Where the boomerang waits and comes back to, in units. */
    const dropZ = () => rig.current!.dog.groundReach * rig.current!.dog.root.scale.x;

    const play = createPlayHost<Object3D, { x: number; y: number; z: number; velocity: { x: number; y: number; z: number } }, Boomerang>({
      add: (object) => rig.current!.scene.add(object),
      remove: (object) => rig.current?.scene.remove(object),
      treat() {
        const s = state.current;
        const { dog, view } = rig.current!;
        const small = smallFrame();
        const dogX = small.x + SIZE / 2;
        const { area } = s.world;
        // From the side with more room.
        const side = area.x + area.width - dogX >= dogX - area.x ? 1 : -1;
        const size = dog.root.scale.x;
        return createTreatToss(dog, {
          from: { x: side * 2.4 * size, y: dog.root.position.y + 1.3 * size, z: 1.2 * size },
          owner: view.owner,
        });
      },
      boomerang() {
        const boomerang = prop();
        const size = rig.current!.dog.root.scale.x;
        holdAt(boomerang, { x: 0, y: WAITS_AT * size, z: dropZ() });
        return { ...boomerang, dispose: () => disposeProp(boomerang.object) };
      },
      fetch({ velocity, ...origin }) {
        const s = state.current;
        const { dog } = rig.current!;
        const small = smallFrame();
        const size = dog.root.scale.x;
        const z = dropZ();
        const ground = dog.root.position.y;
        return createFetch(dog, {
          origin,
          velocity,
          bounds: throwBounds(floor(), s.stage!, small.x + SIZE / 2, pointsPerUnit(), z),
          drop: { x: 0, z },
          owner: { x: 0, y: ground + 1.6 * dog.size.height * size, z: z + 3 },
        });
      },
      room(room, atOnce) {
        const s = state.current;
        const appWindow = getCurrentWindow();
        /** The keyboard, for Escape, and to hear of a click elsewhere. Only after the owner opened the menu. */
        const focus = (on: boolean) =>
          void appWindow
            .setFocusable(on)
            .then(() => (on ? appWindow.setFocus() : undefined))
            .catch((e: unknown) => console.error('the pet window cannot take the keyboard', e));
        s.press = null;
        const r = rig.current;
        if (!r || !s.life) return;
        setMenu(null);
        s.menu = null;
        if (room === 'small') {
          focus(false);
          s.backTo = 1;
          // Not in a hurry, the camera comes forward first, so that the dog does not change its look in one step.
          if (atOnce || !s.stage) {
            s.back = 1;
            shrink();
          } else s.leaving = true;
          return;
        }
        s.leaving = false;
        s.life = { ...s.life, hand: null };
        const small = smallFrame();
        if (room === 'menu') {
          const { frame, side } = menuFrame(small, s.world.area);
          focus(true);
          void petWindow.grow(small, frame, small.x, () => {}, () => {
            if (state.current.life === null || play.playing !== 'menu') return;
            const left = side === 'right' ? SIZE + MENU.gap : 0;
            s.menu = { x: frame.x + left - small.x, y: SIZE - MENU.up - MENU.height, width: MENU.width, height: MENU.height };
            setMenu({ left });
          });
          return;
        }
        // From the menu's window: small first, then the stage.
        void petWindow.shrink(small, () => placer.forget());
        s.stage = stageFrame(small, s.world.area, floor());
        s.back = 1;
        s.backTo = STAGE_BACK;
        const stage = s.stage;
        const view = stageViewFor(stage, small);
        // Escape and clicks elsewhere end the game; a treat needs neither.
        focus(play.playing === 'aim');
        void petWindow.grow(small, stage, stage.x, () => {
          r.setView(view);
          state.current.drawn = stage;
        });
      },
    });
    return play;
  });

  /** It cannot go on: the sequence is given up, and a camera still on its way back is not waited for. */
  const abandon = useCallback(() => {
    host.cancel();
    if (!state.current.leaving) return;
    state.current.back = 1;
    shrink();
  }, [host, shrink]);

  useEffect(() => {
    // The sequence is no good in a window of the wrong size. Nothing happens if none is on.
    windowFailed.current = () => host.cancel();
  }, [host]);

  /** After an error in a frame: no sequence, the small window, and clicks go past until a frame says otherwise. */
  const [contained] = useState(() => {
    const recover = { run: () => {} };
    return { recover, frame: createContainment(() => recover.run(), (e) => console.error('the pet gave up what it was doing', e)) };
  });
  useEffect(() => {
    contained.recover.run = () => {
      clickThrough.set(true);
      state.current.press = null;
      try {
        abandon();
      } finally {
        // Whatever became of that, the window is not left large.
        if (petWindow.grown || petWindow.busy) shrink();
      }
    };
  }, [contained, clickThrough, petWindow, abandon, shrink]);

  useEffect(() => {
    const watch = watchPointer(() => placer.at);
    pointer.current = watch;
    return () => watch.stop();
  }, [placer]);
  useEffect(
    () =>
      watchWindows(
        () => state.current.life?.perch != null,
        (windows, before) => {
          const s = state.current;
          s.world = { ...s.world, windows };
          if (!s.life) {
            s.life = startLife(readPlace(localStorage.getItem(PLACE_KEY)), s.world, s.width, Math.random);
            return;
          }
          if ((host.playing !== 'none' || s.leaving) && s.life.perch && groundGone(s.life, before, s.world, s.width)) abandon();
          s.life = seeWindows(s.life, before, s.world, s.width);
        },
      ),
    [host, abandon],
  );
  const bark = useCallback(() => {
    const s = state.current;
    // While it plays, one is kept for afterwards.
    if (host.playing !== 'none' || s.stage || petWindow.busy) s.called = true;
    else if (s.life) s.life = notify(s.life, Math.random);
  }, [host, petWindow]);
  useEffect(() => onPetNotify(bark), [bark]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && host.leave();
    const blur = () => host.leave();
    const gone = () => abandon();
    const hidden = () => document.hidden && abandon();
    window.addEventListener('keydown', key);
    window.addEventListener('blur', blur);
    window.addEventListener('pagehide', gone);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pagehide', gone);
      document.removeEventListener('visibilitychange', hidden);
      abandon();
    };
  }, [host, abandon]);

  /** What a press has turned into. */
  const take = useCallback(
    (event: PressEvent) => {
      const s = state.current;
      const from = s.press?.from;
      const next = stepPress(s.press, event);
      s.press = next.press;
      if (next.effect === 'menu') {
        if (s.life) s.life = { ...s.life, hand: null };
        host.openMenu();
      } else if (next.effect === 'drag' && from && event.type === 'move' && s.life) {
        // Taken while something was going on: that is over, and the dog is picked up where it is.
        abandon();
        if (!s.life.hand) s.life = { ...press(s.life, event.at) };
        s.life = moveHand({ ...s.life, hand: { ...s.life.hand!, from } }, event.at);
      }
      return next.effect;
    },
    [host, abandon],
  );

  const frame = useCallback(
    (dog: Dog3D, seconds: number) => {
      const s = state.current;
      const r = rig.current!;
      const view = r.view;
      const dt = Math.min(seconds, MAX_STEP);
      s.seconds += dt;
      const scale = cycle ? growthScale(growthStage(s.seconds)) : 1;
      dog.root.scale.setScalar(scale);
      s.width = SIZE * scale;
      const unit = view.unit * scale;
      const px = (height: number) => (view.rowOf(0) - view.rowOf(height)) * scale;
      // Half a second without an answer about the windows: then there are none.
      if (!s.life && s.seconds > 0.5) s.life = startLife(readPlace(localStorage.getItem(PLACE_KEY)), s.world, s.width, Math.random);
      if (!s.life) {
        dog.update(dt);
        return 1;
      }
      if (screenSize() !== s.screen) {
        s.screen = screenSize();
        abandon();
      }
      take({ type: 'tick', seconds: s.seconds });

      // The camera goes back and comes forward, on the stage only.
      if (s.stage && petWindow.grown && !petWindow.busy && s.back !== s.backTo) {
        const step = (dt / BACK_SECONDS) * (STAGE_BACK - 1);
        s.back = s.back < s.backTo ? Math.min(s.backTo, s.back + step) : Math.max(s.backTo, s.back - step);
        r.setView(stageViewFor(s.stage, smallFrame(), s.back));
      }
      if (s.leaving && s.back === 1 && !petWindow.busy) shrink();

      const at = pointer.current?.read() ?? null;
      const small = smallFrame();
      const inWindow = at && { x: at.x - small.x, y: at.y - small.y };
      const was = s.pointerWas;
      s.pointerWas = at;

      // Nothing else goes on while a finger is on it, the menu is open, or it plays.
      const grounded = !s.life.flight && !s.life.beat;
      const still = (s.press !== null && grounded) || host.playing !== 'none' || s.stage !== null || petWindow.grown !== null || petWindow.busy;
      const carried = s.life.hand !== null && s.press === null;
      let shadow = 1;
      if (still && !carried) {
        s.waited = true;
        if (!host.update(dt)) {
          dog.setTravel(0);
          if (s.action === 'walk') dog.setAction((s.action = 'idle'));
          if (at && inWindow && host.playing !== 'none' && host.playing !== 'treat') dog.lookAt(view.pointAt(inWindow.x, inWindow.y));
          else if (host.playing === 'none') dog.lookAt(view.owner);
          dog.update(dt);
        } else s.action = null;
        // Where it waits, a dog that was happy comes to rest again.
        if (host.playing === 'aim' && dog.action === 'happy' && Math.random() < dt / 1.5) dog.setAction('idle');
      } else {
        if (s.waited) {
          s.waited = false;
          s.life = heldUp(s.life);
        }
        if (s.called) {
          s.called = false;
          s.life = notify(s.life, Math.random);
        }
        const life = (s.life = stepLife(
          s.life,
          dt,
          s.world,
          { width: s.width, pace: dog.walkSpeed * unit, grip: { high: px(dog.grip.high), low: px(dog.grip.low) } },
          Math.random,
        ));
        if (s.put && !life.flight) {
          s.put = false;
          save(life, s.world, s.width);
        }

        const { mood } = life.mind;
        const { action, heading } = show(life);
        s.attention = stepAttention(
          s.attention,
          dt,
          {
            walking: isWalking(life.walker.phase),
            pointer: inWindow && { distance: Math.hypot(inWindow.x - SIZE / 2, inWindow.y - SIZE / 2), moved: was !== null && Math.hypot(at!.x - was.x, at!.y - was.y) > 0.5 },
          },
          Math.random,
        );
        const gaze = mood === 'held' ? 'owner' : mood === 'happy' && at ? 'pointer' : s.attention.gaze;
        const target = gaze === 'pointer' && inWindow ? view.pointAt(inWindow.x, inWindow.y) : gaze === 'owner' ? view.owner : null;
        dog.lookAt(target);
        const turns = TURNS.has(mood) && isThere(life.walker) && action !== 'spin' && gaze === 'pointer' && target;
        s.turned = stepTurned(s.turned, dt, turns ? Math.atan2(target.x, target.z) : null, heading);

        // The very distance its feet take it, so that the paws stay where they are.
        dog.setTravel(dt ? life.walked / unit / dt : 0, (life.walker.dir * Math.PI) / 2);
        dog.drag(life.handSpeed / unit, life.handHeight / px(1));
        // Only when it changes: a spin ends by itself, and asking again would start the next one.
        if (action !== s.action) dog.setAction(action);
        dog.setHeading(s.turned.heading ?? heading, !s.started);
        s.started = true;
        s.action = action;
        dog.update(dt);
        const corner = smallFrame();
        if (!petWindow.grown && !petWindow.busy) placer.place(corner.x, corner.y);
        // High in the air there is nothing for a shadow to fall on.
        shadow = Math.max(0, 1 - heightOver(life, s.world, s.width) / (SHADOW_HEIGHT * s.width));
      }

      // Where there is nothing of it, the window is not there for the pointer. If nobody knows where that is, it takes all clicks.
      if (!petWindow.busy) {
        const origin = canvasOrigin();
        const local = at && { x: at.x - origin.x, y: at.y - origin.y };
        const boomerang = host.grabbable;
        const prop: Circle | null = boomerang && { ...seenAt(r, boomerang), radius: GRAB };
        const dogHit = local !== null && r.touches(local.x, local.y);
        const on =
          carried ||
          host.playing === 'held' ||
          s.press !== null ||
          (local !== null && takesPointer(local, { menu: s.menu, prop, dog: () => dogHit }));
        clickThrough.set(at !== null && !on);
        setCursor(!on ? 'default' : host.playing === 'held' ? 'grabbing' : 'grab');
      }
      return shadow;
    },
    [cycle, placer, clickThrough, petWindow, host, take, abandon, shrink, smallFrame, canvasOrigin],
  );
  const onFrame = useCallback((dog: Dog3D, seconds: number) => contained.frame(() => frame(dog, seconds), 1), [contained, frame]);

  /** From the top left of the canvas. */
  const local = (e: PointerEvent) => {
    const box = (e.currentTarget.querySelector('canvas') as HTMLCanvasElement).getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const screen = (e: PointerEvent) => ({ x: e.screenX, y: e.screenY });

  /** The boomerang in the hand goes where the pointer is, at its own depth. */
  const follow = (p: Point) => {
    const r = rig.current;
    const boomerang = host.grabbable;
    if (!r || !boomerang) return null;
    const size = r.dog.root.scale.x;
    const z = r.dog.groundReach * size;
    const seen = r.atDepth(p.x, p.y, z);
    const middle = { x: seen.x, y: Math.min(Math.max(seen.y, 0.15 * size), 2.2 * size), z };
    holdAt(boomerang, middle);
    return middle;
  };

  const down = (e: PointerEvent) => {
    const s = state.current;
    const r = rig.current;
    if (!r || !s.life || e.button !== 0) return;
    const p = local(e);
    // A click anywhere but in it closes the menu.
    host.closeMenu();
    // A press on a dog that is on its way out of a sequence finds its window small.
    if (s.leaving) abandon();
    const boomerang = host.grabbable;
    if (boomerang && !petWindow.busy) {
      const at = seenAt(r, boomerang);
      if (Math.hypot(p.x - at.x, p.y - at.y) <= GRAB) {
        e.currentTarget.setPointerCapture(e.pointerId);
        // It waits as a prop of its own or lies where the sequence left it: either way it is tipped up now.
        boomerang.object.rotation.set(TIPPED, 0, 0);
        host.grab();
        s.samples = [{ ...screen(e), t: e.timeStamp }];
        follow(p);
        return;
      }
    }
    if (!r.touches(p.x, p.y)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    take({ type: 'down', button: 0, at: screen(e), seconds: s.seconds });
    if (host.playing === 'none') s.life = press(s.life, screen(e));
  };
  const move = (e: PointerEvent) => {
    const s = state.current;
    if (host.playing === 'held') {
      s.samples = [...s.samples.slice(-20), { ...screen(e), t: e.timeStamp }];
      follow(local(e));
      return;
    }
    if (s.press) take({ type: 'move', at: screen(e) });
    else if (s.life?.hand) s.life = moveHand(s.life, screen(e));
  };
  const up = (clicked: boolean, e: PointerEvent) => {
    const s = state.current;
    const r = rig.current;
    if (host.playing === 'held') {
      const boomerang = host.grabbable;
      if (!r || !s.life || !boomerang) return;
      const small = smallFrame();
      const dogX = small.x + SIZE / 2;
      const range = floor();
      const thrown = clicked ? throwOf(flickOf(s.samples, e.timeStamp), pointsPerUnit(), { left: dogX - range.min, right: range.max - dogX }) : null;
      const origin = follow(local(e));
      if (thrown && origin) {
        host.throwIt({ ...origin, velocity: thrown });
      } else {
        const size = r.dog.root.scale.x;
        holdAt(boomerang, { x: 0, y: WAITS_AT * size, z: r.dog.groundReach * size });
        host.putBack();
      }
      return;
    }
    take({ type: clicked ? 'up' : 'cancel' });
    if (!s.life?.hand) return;
    s.put = s.life.mind.mood === 'held';
    s.life = release(s.life, clicked, s.world, s.width, Math.random);
  };

  return (
    <div
      style={{ position: 'fixed', inset: 0, cursor, touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none' }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={(e) => up(true, e)}
      onPointerCancel={(e) => up(false, e)}
      onLostPointerCapture={(e) => up(false, e)}
      onContextMenu={(e) => {
        e.preventDefault();
        const s = state.current;
        const p = local(e as unknown as PointerEvent);
        if (!s.life || s.life.flight || s.life.beat || !rig.current?.touches(p.x, p.y)) return;
        // Not with the dog in the hand: it would be left hanging. A ctrl+click has a hand too, which has gone nowhere.
        const { hand, mind } = s.life;
        if (hand && (mind.mood === 'held' || hand.t > 0 || isDrag(hand.from, hand.at))) return;
        // As for the left button: a dog on its way out of a sequence finds its window small.
        if (s.leaving) abandon();
        if (host.playing === 'none') take({ type: 'context' });
      }}
    >
      <style>{CSS}</style>
      <Pet3DCanvas size={SIZE} model={model} onFrame={onFrame} rig={rig} className="pet-canvas" />
      {menu && <PetMenu left={menu.left} bottom={MENU.up} onFeed={host.feed} onPlay={host.play} />}
    </div>
  );
}

/** The window it stands on went away, moved, or was resized. */
function groundGone(life: Life, before: Rect[], world: World, width: number): boolean {
  const id = life.perch!.windowId;
  const [was, is] = [before, world.windows].map((windows) => windows.find((w) => w.id === id));
  if (!is || (was && (was.x !== is.x || was.y !== is.y || was.width !== is.width))) return true;
  return !currentPerch(life.perch!, world.windows, { id: -1, ...world.area }, life.at.x, width);
}

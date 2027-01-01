/**
 * Development only: the 3D dog in its small window. `life` says where it is and what it does; here it gets its
 * senses (the pointer, other apps' windows, the owner's hand), and the window and the model follow.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { ActionName, Dog3D } from '@tarry/pet/dog3d';
import { startAttention, startTurned, stepAttention, stepTurned } from './attention';
import { isThere, isWalking } from './behavior3d';
import { readPlace, writePlace, type Point } from './carry';
import { createClickThrough } from './clickThrough';
import type { DogModel } from './dogModels';
import { dogView, type DogView } from './dogView';
import { growthScale, growthStage } from './growth';
import { heightOver, moveHand, notify, placeOf, press, release, seeWindows, show, startLife, stepLife, type Life, type World } from './life';
import type { Mood } from './mind';
import { watchWindows } from './otherWindows';
import { Pet3DCanvas } from './Pet3DCanvas';
import { onPetNotify } from './petNotify';
import { createWindowPlacer } from './placeWindow';
import { watchPointer } from './pointer';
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

const save = (life: Life, world: World, width: number) => localStorage.setItem(PLACE_KEY, writePlace(placeOf(life, world, width)));

export function PetSpike3D({ area, cycle, model }: { area: WorkArea; cycle: boolean; model: DogModel }) {
  const [placer] = useState(createWindowPlacer);
  const [clickThrough] = useState(createClickThrough);
  const [over, setOver] = useState(false);
  const pointer = useRef<ReturnType<typeof watchPointer> | null>(null);
  const touches = useRef<(x: number, y: number) => boolean>(() => false);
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
    /** It was put somewhere and has not arrived yet. */
    put: false,
    seconds: 0,
  }));
  const state = useRef(initial);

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
          if (s.life) s.life = seeWindows(s.life, before, s.world, s.width);
          else s.life = startLife(readPlace(localStorage.getItem(PLACE_KEY)), s.world, s.width, Math.random);
        },
      ),
    [],
  );
  const bark = useCallback(() => {
    const s = state.current;
    if (s.life) s.life = notify(s.life, Math.random);
  }, []);
  useEffect(() => onPetNotify(bark), [bark]);

  const onFrame = useCallback(
    (dog: Dog3D, seconds: number, view: DogView) => {
      const s = state.current;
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
      const at = pointer.current?.read() ?? null;
      const corner = { x: life.at.x + life.lag.x - SIZE / 2, y: life.at.y + life.lag.y - FEET };
      const inWindow = at && { x: at.x - corner.x, y: at.y - corner.y };
      const was = s.pointerWas;
      s.pointerWas = at;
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
      dog.setHeading(s.turned.heading ?? heading, s.action === null);
      s.action = action;
      dog.update(dt);
      placer.place(corner.x, corner.y);

      // Where there is no dog, the window is not there for the pointer. If nobody knows where that is, it takes all clicks.
      const on = life.hand !== null || (inWindow !== null && touches.current(inWindow.x, inWindow.y));
      clickThrough.set(at !== null && !on);
      setOver(on);
      // High in the air there is nothing for a shadow to fall on.
      return Math.max(0, 1 - heightOver(life, s.world, s.width) / (SHADOW_HEIGHT * s.width));
    },
    [cycle, placer, clickThrough],
  );

  const down = (e: PointerEvent) => {
    const s = state.current;
    if (!s.life || e.button !== 0 || !touches.current(e.clientX, e.clientY)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    s.life = press(s.life, { x: e.screenX, y: e.screenY });
  };
  const move = (e: PointerEvent) => {
    const s = state.current;
    if (s.life?.hand) s.life = moveHand(s.life, { x: e.screenX, y: e.screenY });
  };
  const up = (clicked: boolean) => {
    const s = state.current;
    if (!s.life?.hand) return;
    s.put = s.life.mind.mood === 'held';
    s.life = release(s.life, clicked, s.world, s.width, Math.random);
  };

  return (
    <div
      style={{ width: SIZE, height: SIZE, cursor: over ? 'grab' : 'default', touchAction: 'none', userSelect: 'none' }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => up(true)}
      onPointerCancel={() => up(false)}
      onLostPointerCapture={() => up(false)}
      onContextMenu={(e) => {
        e.preventDefault();
        // Development: stands in for a notification. The window never gets the keyboard, so it is not a key.
        if (import.meta.env.DEV && touches.current(e.clientX, e.clientY)) bark();
      }}
    >
      <Pet3DCanvas size={SIZE} model={model} onFrame={onFrame} touches={touches} />
    </div>
  );
}

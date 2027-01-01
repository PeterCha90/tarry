/**
 * Development only: the 3D dog in the walking window. `mind` says what it wants, the walker moves it, and
 * `behavior3d` is between them. The owner clicks it, or picks it up and puts it down somewhere else.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { ActionName, Dog3D } from '@tarry/pet/dog3d';
import { startAttention, stepAttention } from './attention';
import { directDog, isThere, isWalking, standAt, steer, TIMING } from './behavior3d';
import { carryTo, fall, isDrag, readPlace, writePlace, type Spot } from './carry';
import { createClickThrough } from './clickThrough';
import type { DogModel } from './dogModels';
import type { DogView } from './dogView';
import { growthScale, growthStage } from './growth';
import { alert, land, letGo, pickUp, poke, startMind, stepMind, type Mood } from './mind';
import { Pet3DCanvas } from './Pet3DCanvas';
import { onPetNotify } from './petNotify';
import { createWindowPlacer } from './placeWindow';
import { watchPointer } from './pointer';
import { ADULT_WIDTH, MAX_STEP, startWalking, stepWalker } from './walker';
import type { WorkArea } from './workArea';

/** The window is a square this wide (see `pet_spike_open`). */
const SIZE = ADULT_WIDTH;
const PLACE_KEY = 'tarry.pet.place';
/** In these it looks at the owner, whatever else goes on. */
const MINDS_OWNER = new Set<Mood>(['begging', 'sulking', 'alert', 'held', 'falling']);

/** The button is down on the dog. Places are on the screen, since the window goes along. */
interface Press {
  from: { x: number; y: number };
  at: { x: number; y: number };
  start: Spot;
}

function start(area: WorkArea) {
  const room = area.width - SIZE;
  const placed = readPlace(localStorage.getItem(PLACE_KEY), room);
  const walker = startWalking(placed ?? room / 2, Math.random);
  return {
    walker: placed === null ? walker : standAt(walker, placed),
    mind: startMind(Math.random, placed === null ? 'walking' : 'resting'),
    attention: startAttention(),
    lift: 0,
    fallSpeed: 0,
    /** Of the hand, in px per second. */
    handSpeed: 0,
    press: null as Press | null,
    action: null as ActionName | null,
    seconds: 0,
  };
}

export function PetSpike3D({ area, cycle, model }: { area: WorkArea; cycle: boolean; model: DogModel }) {
  const [placer] = useState(createWindowPlacer);
  const [clickThrough] = useState(createClickThrough);
  const [over, setOver] = useState(false);
  const pointer = useRef<ReturnType<typeof watchPointer> | null>(null);
  const touches = useRef<(x: number, y: number) => boolean>(() => false);
  const [initial] = useState(() => start(area));
  const state = useRef(initial);

  useEffect(() => {
    const watch = watchPointer(() => placer.at);
    pointer.current = watch;
    return () => watch.stop();
  }, [placer]);
  const bark = useCallback(() => (state.current.mind = alert(state.current.mind, Math.random)), []);
  useEffect(() => onPetNotify(bark), [bark]);

  const onFrame = useCallback(
    (dog: Dog3D, seconds: number, view: DogView) => {
      const s = state.current;
      const dt = Math.min(seconds, MAX_STEP);
      s.seconds += dt;
      const scale = cycle ? growthScale(growthStage(s.seconds)) : 1;
      if (dog.root.scale.x !== scale) {
        // It grows around its middle, not from its left edge.
        s.walker = { ...s.walker, x: s.walker.x + (SIZE * (dog.root.scale.x - scale)) / 2 };
        dog.root.scale.setScalar(scale);
      }
      const width = SIZE * scale;
      const unit = view.unit * scale;
      const before = s.walker;

      const { press } = s;
      if (press && s.mind.mood !== 'held' && isDrag(press.from, press.at)) s.mind = pickUp(s.mind, Math.random);
      s.mind = stepMind(s.mind, dt, isThere(s.walker), Math.random);
      const carried = s.mind.mood === 'held' || s.mind.mood === 'falling';
      if (press && s.mind.mood === 'held') {
        const { x, lift } = carryTo(press.start, { x: press.at.x - press.from.x, y: press.at.y - press.from.y }, area, width);
        if (dt) s.handSpeed += ((x - before.x) / dt - s.handSpeed) * (1 - Math.exp(-dt * 15));
        s.walker = standAt(before, x);
        s.lift = lift;
      } else if (s.mind.mood === 'falling') {
        const next = fall(s.lift, s.fallSpeed, dt);
        [s.lift, s.fallSpeed, s.handSpeed] = [next.lift, next.speed, 0];
        if (next.landed) {
          s.mind = land(s.mind, Math.random);
          localStorage.setItem(PLACE_KEY, writePlace(s.walker.x, area.width - width));
        }
      } else s.walker = stepWalker(steer(before, s.mind.mood === 'walking'), dt, area, { width, pace: dog.walkSpeed * unit, timing: TIMING }, Math.random);

      const { heading, action } = directDog(s.walker, s.mind);
      // The very distance the window moves, so that the paws stay where they are.
      dog.setTravel(dt && !carried ? Math.abs(s.walker.x - before.x) / unit / dt : 0, (s.walker.dir * Math.PI) / 2);
      dog.drag(s.handSpeed / unit);
      // Only when it changes: a spin ends by itself, and asking again would start the next one.
      if (action !== s.action) dog.setAction(action);
      s.action = action;
      dog.setHeading(heading, s.seconds === dt);

      const at = pointer.current?.read() ?? null;
      const distance = at && Math.hypot(at.x - SIZE / 2, at.y - SIZE / 2);
      s.attention = stepAttention(s.attention, dt, { walking: isWalking(s.walker.phase), pointer: distance }, Math.random);
      const { mood } = s.mind;
      const gaze = MINDS_OWNER.has(mood) ? 'owner' : mood === 'happy' ? (at ? 'pointer' : 'owner') : s.attention.gaze;
      dog.lookAt(gaze === 'pointer' && at ? view.pointAt(at.x, at.y) : gaze === 'owner' ? view.owner : null);
      dog.update(dt);
      placer.place(area.x + s.walker.x - (SIZE - width) / 2, area.y + area.height - SIZE - s.lift);

      // Where there is no dog, the window is not there for the pointer. If nobody knows where that is, it takes all clicks.
      const on = press !== null || (at !== null && touches.current(at.x, at.y));
      clickThrough.set(at !== null && !on);
      setOver(on);
    },
    [area, cycle, placer, clickThrough],
  );

  const down = (e: PointerEvent) => {
    if (e.button !== 0 || !touches.current(e.clientX, e.clientY)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const from = { x: e.screenX, y: e.screenY };
    const { walker, lift } = state.current;
    state.current.press = { from, at: from, start: { x: walker.x, lift } };
  };
  const move = (e: PointerEvent) => {
    const { press } = state.current;
    if (press) press.at = { x: e.screenX, y: e.screenY };
  };
  const release = (clicked: boolean) => {
    const s = state.current;
    if (!s.press) return;
    const dragged = isDrag(s.press.from, s.press.at);
    s.press = null;
    if (s.mind.mood === 'held') {
      s.mind = letGo(s.mind, Math.random);
      s.fallSpeed = 0;
    } else if (clicked && !dragged) s.mind = poke(s.mind, Math.random);
  };

  return (
    <div
      style={{ width: SIZE, height: SIZE, cursor: over ? 'grab' : 'default', touchAction: 'none', userSelect: 'none' }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => release(true)}
      onPointerCancel={() => release(false)}
      onLostPointerCapture={() => release(false)}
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

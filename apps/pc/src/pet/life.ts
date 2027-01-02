/**
 * The dog in the world of the screen: on the floor, on top of another app's window, in the hand, or in the air.
 * Plain functions of plain state. All places are points of the screen, y down, of the middle of the dog and the
 * ground under its feet. What it wants comes from `mind`, how it walks from `walker`, what it can stand on from `perch`.
 */
import type { ActionName } from '@tarry/pet/dog3d';
import { directDog, isThere, standAt, steer, TIMING } from './behavior3d';
import { fly, HOP, isDrag, type Flight, type Place, type Point } from './carry';
import { alert, arrive, letGo, pickUp, poke, startMind, stepMind, type Mind } from './mind';
import { currentPerch, findPerches, landingFor, walkRange, type Perch, type Rect } from './perch';
import { startWalking, stepWalker, type WalkerState } from './walker';

/** The jolt of a dog whose window goes away, before it falls. */
export const STARTLE_SECONDS = 0.3;
/** Gathering for a jump. */
export const CROUCH_SECONDS = 0.5;
/** How long it stands after it came down. */
const SETTLE_SECONDS = 0.7;
/** The dog goes into the hand over this long, and is not torn there. */
const GRASP_SECONDS = 0.25;
/** How fast a small step in where it is (a window that moved, an edge it snaps to) is made up for, per second. */
const CATCH_UP = 30;
/** How fast it is pushed along by the end of a window that gets narrower, in px per second. */
const PUSH = 260;

type Rand = () => number;

export interface World {
  /** The part of the screen it may be in, and the height of the floor under its feet. */
  area: { x: number; y: number; width: number; height: number };
  floorY: number;
  /** Other apps' windows, front to back. */
  windows: Rect[];
}

interface Hand {
  from: Point;
  at: Point;
  /** From the pointer to the dog when it was taken. */
  offset: Point;
  /** Seconds it has been carried. 0 is a click so far. */
  t: number;
}

export interface Life {
  mind: Mind;
  /** Its `x` is from the left end of what the dog stands on. */
  walker: WalkerState;
  at: Point;
  /** What it stands on, or null for the floor, and the window that belongs to it as it was last seen. */
  perch: Perch | null;
  hand: Hand | null;
  flight: (Flight & { from: number | null }) | null;
  beat: { kind: 'crouch' | 'startle'; left: number } | null;
  /** Way to the end it wants to jump from. */
  leave: 1 | -1;
  /** How far from `at` it is still drawn. */
  lag: Point;
  /** Distance its own feet took it in the last step, and how fast the hand went, in px. */
  walked: number;
  handSpeed: number;
  /** How high the hand is over the ground under `at`. */
  handHeight: number;
}

export interface Dog {
  width: number;
  /** Full walking speed in px per second. */
  pace: number;
  /** How high over the ground a hand holds it, hanging free and at the least, in px. */
  grip: { high: number; low: number };
}

const within = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));
const screenOf = ({ area }: World): Rect => ({ id: -1, ...area });

/** A dog this much of its width high has to fit between an edge and the top of the screen. */
const HEAD_ROOM = 0.75;
const fits = (p: Perch, { area }: World, width: number) => p.y - HEAD_ROOM * width >= area.y;
const edges = (world: World, width: number) => findPerches(world.windows, screenOf(world), width).filter((p) => fits(p, world, width));

/** The stretch the left edge of the dog's own width may move over. */
function groundOf(perch: Perch | null, { area }: World, width: number) {
  if (!perch) return { left: area.x, width: area.width };
  const { min, max } = walkRange(perch, width);
  return { left: min - width / 2, width: max - min + width };
}

export function startLife(place: Place | null, world: World, width: number, rand: Rand): Life {
  const { area, floorY } = world;
  const room = area.width - width;
  const x = area.x + width / 2 + (place?.share ?? 0.5) * room;
  const landing = place?.feetY != null ? landingFor(edges(world, width), x, place.feetY, floorY) : null;
  const perch = landing && !landing.falls ? landing.perch : null;
  const walker = startWalking(0, rand);
  return {
    mind: startMind(rand, place ? 'resting' : 'walking'),
    walker: place ? standAt(walker, 0) : walker,
    at: { x, y: perch?.y ?? floorY },
    perch,
    hand: null,
    flight: null,
    beat: null,
    leave: 1,
    lag: { x: 0, y: 0 },
    walked: 0,
    handSpeed: 0,
    handHeight: 0,
  };
}

export const placeOf = (s: Life, { area }: World, width: number): Place => ({
  share: within((s.at.x - area.x - width / 2) / Math.max(1, area.width - width), 0, 1),
  feetY: s.perch?.y ?? null,
});

/** How far it is above what it would come down on. */
export function heightOver(s: Life, world: World, width: number): number {
  if (s.perch) return 0;
  const below = edges(world, width).filter((p) => p.left <= s.at.x && s.at.x <= p.right && p.y >= s.at.y - 1);
  return Math.max(0, Math.min(world.floorY, ...below.map((p) => p.y)) - s.at.y);
}

/** The button goes down on the dog, moves, and comes up. */
export const press = (s: Life, at: Point): Life => ({
  ...s,
  hand: { from: at, at, offset: { x: s.at.x + s.lag.x - at.x, y: s.at.y + s.lag.y - at.y }, t: 0 },
});
export const moveHand = (s: Life, at: Point): Life => (s.hand ? { ...s, hand: { ...s.hand, at } } : s);

export function release(s: Life, clicked: boolean, world: World, width: number, rand: Rand): Life {
  if (!s.hand) return s;
  const free: Life = { ...s, hand: null, handSpeed: 0 };
  if (s.mind.mood !== 'held') return clicked && !isDrag(s.hand.from, s.hand.at) ? { ...free, mind: poke(s.mind, rand) } : free;
  const mind = letGo(s.mind, rand);
  const landing = landingFor(edges(world, width), s.at.x, s.at.y, world.floorY);
  if (landing.falls) return { ...free, mind, flight: { vx: 0, vy: 0, from: null } };
  return settle({ ...free, mind, lag: { x: s.lag.x, y: s.at.y + s.lag.y - landing.y }, at: { x: s.at.x, y: landing.y } }, landing.perch);
}

export const notify = (s: Life, rand: Rand): Life => ({ ...s, mind: alert(s.mind, rand) });

/** It stands there for a moment, facing the way it faced. */
const settle = (s: Life, perch: Perch | null): Life => ({
  ...s,
  perch,
  flight: null,
  beat: null,
  walker: { ...s.walker, phase: 'looking', target: s.walker.facing, speed: 0, t: 0, duration: SETTLE_SECONDS, stop: 'glance' },
});

/** Back from playing with the owner, at `x`: it stands there facing them, and rests. */
export const played = (s: Life, x: number, rand: Rand): Life => ({
  ...s,
  at: { x, y: s.at.y },
  mind: { ...startMind(rand, 'resting'), hopIn: s.mind.hopIn },
  walker: standAt(s.walker, 0),
  hand: null,
  lag: { x: 0, y: 0 },
  walked: 0,
  handSpeed: 0,
});

/** It was held still, as for the menu: a dog that was walking sets off again rather than being at full speed at once. */
export const heldUp = (s: Life): Life =>
  s.walker.phase === 'walking' || s.walker.phase === 'slowing'
    ? { ...s, walked: 0, walker: { ...s.walker, phase: 'starting', t: 0, speed: 0 } }
    : { ...s, walked: 0 };

/** New places of the windows. What it stands on takes it along, or is gone. */
export function seeWindows(s: Life, before: Rect[], world: World, width: number): Life {
  if (!s.perch || s.hand || s.flight) return s;
  const id = s.perch.windowId;
  const [was, is] = [before, world.windows].map((windows) => windows.find((w) => w.id === id));
  // A window that only got another width was pulled at one end: that does not carry the dog.
  const moved = was && is && was.width === is.width ? is.x - was.x : 0;
  const x = s.at.x + moved;
  const perch = currentPerch(s.perch, world.windows, screenOf(world), x, width);
  if (!perch || !fits(perch, world, width)) return s.beat?.kind === 'startle' ? s : { ...s, beat: { kind: 'startle', left: STARTLE_SECONDS } };
  // Back again in time, as when another window only passed in front.
  const beat = s.beat?.kind === 'startle' ? null : s.beat;
  return { ...s, perch, beat, at: { x, y: perch.y }, lag: { x: s.lag.x - moved, y: s.lag.y + s.at.y - perch.y } };
}

/** The ends of its window it could jump from: those with screen beside them to come down in. */
export function freeEnds(s: Life, { area }: World, width: number): (1 | -1)[] {
  if (!s.perch) return [];
  const ends: (1 | -1)[] = [];
  if (s.perch.left - width / 2 >= area.x) ends.push(-1);
  if (s.perch.right + width / 2 <= area.x + area.width) ends.push(1);
  return ends;
}

export function stepLife(s: Life, dt: number, world: World, dog: Dog, rand: Rand): Life {
  if (dt <= 0) return s;
  const fade = Math.exp(-dt * CATCH_UP);
  s = { ...s, walked: 0, lag: { x: s.lag.x * fade, y: s.lag.y * fade } };
  if (s.hand && (s.hand.t > 0 || isDrag(s.hand.from, s.hand.at))) return carryOn(s, s.hand, dt, world, dog, rand);
  if (s.flight) return flyOn(s, s.flight, dt, world, dog, rand);
  if (s.beat) {
    const left = s.beat.left - dt;
    if (left > 0) return { ...s, beat: { ...s.beat, left } };
    const hops = s.beat.kind === 'crouch';
    return { ...s, beat: null, flight: { vx: hops ? s.leave * HOP.forward : 0, vy: hops ? -HOP.up : 0, from: s.perch?.windowId ?? null }, perch: null };
  }
  return walkOn(s, dt, world, dog, rand);
}

function carryOn(s: Life, hand: Hand, dt: number, { area, floorY }: World, dog: Dog, rand: Rand): Life {
  const t = hand.t + dt;
  const u = Math.min(1, t / GRASP_SECONDS);
  const near = u * u * (3 - 2 * u);
  // The scruff goes under the pointer. Near the floor the dog cannot hang all the way down.
  const handHeight = within(floorY - hand.at.y, dog.grip.low, dog.grip.high);
  const held = { x: hand.at.x, y: hand.at.y + handHeight };
  const at = {
    x: within(hand.at.x + hand.offset.x * (1 - near) + (held.x - hand.at.x) * near, area.x + dog.width / 2, area.x + area.width - dog.width / 2),
    y: Math.min(floorY, (hand.at.y + hand.offset.y) * (1 - near) + held.y * near),
  };
  return {
    ...s,
    mind: s.mind.mood === 'held' ? s.mind : pickUp(s.mind, rand),
    hand: { ...hand, t },
    at,
    lag: { x: 0, y: 0 },
    perch: null,
    flight: null,
    beat: null,
    walker: standAt(s.walker, 0),
    handHeight,
    handSpeed: s.handSpeed + ((at.x - s.at.x) / dt - s.handSpeed) * (1 - Math.exp(-dt * 15)),
  };
}

function flyOn(s: Life, flight: NonNullable<Life['flight']>, dt: number, world: World, dog: Dog, rand: Rand): Life {
  const { area, floorY } = world;
  const next = fly(s.at, flight, dt);
  const at = { x: within(next.at.x, area.x + dog.width / 2, area.x + area.width - dog.width / 2), y: next.at.y };
  // It lands on the first edge it comes past on its way down, but not again on the one it jumped from.
  const [edge] = edges(world, dog.width)
    .filter((p) => p.windowId !== flight.from && p.left <= at.x && at.x <= p.right && p.y >= s.at.y && p.y <= at.y)
    .sort((a, b) => a.y - b.y);
  if (next.flight.vy > 0 && (edge || at.y >= floorY)) return settle({ ...s, mind: arrive(s.mind, rand), at: { x: at.x, y: edge?.y ?? floorY } }, edge ?? null);
  return { ...s, at, flight: { ...next.flight, from: flight.from } };
}

function walkOn(s: Life, dt: number, world: World, dog: Dog, rand: Rand): Life {
  const ends = freeEnds(s, world, dog.width);
  const mind = stepMind(s.mind, dt, isThere(s.walker), rand, ends.length > 0);
  const ground = groundOf(s.perch, world, dog.width);
  const reach = { low: ground.left + dog.width / 2, high: ground.left + ground.width - dog.width / 2 };
  // A window that got narrower pushes the dog along before it walks there again.
  const x = s.at.x < reach.low ? Math.min(reach.low, s.at.x + PUSH * dt) : s.at.x > reach.high ? Math.max(reach.high, s.at.x - PUSH * dt) : s.at.x;
  if (x < reach.low || x > reach.high) return { ...s, mind, at: { ...s.at, x } };

  const before = { ...s.walker, x: x - reach.low };
  const walks = mind.mood === 'walking' || mind.mood === 'leaving';
  const walker = stepWalker(steer(before, walks), dt, ground, { width: dog.width, pace: dog.pace, timing: TIMING }, rand);
  const next: Life = { ...s, mind, walker, at: { ...s.at, x: reach.low + walker.x }, walked: Math.abs(walker.x - before.x) };
  if (mind.mood !== 'leaving') return next;
  const leave = s.mind.mood === 'leaving' && ends.includes(s.leave) ? s.leave : ends.includes(walker.dir) ? walker.dir : ends[0]!;
  const atEnd = walker.phase === 'standing' && walker.stop === 'edge' && walker.dir === leave;
  return { ...next, leave, beat: atEnd ? { kind: 'crouch', left: CROUCH_SECONDS } : null };
}

/** What the dog does, and where it faces. */
export function show(s: Life): { heading: number; action: ActionName } {
  const { heading, action } = directDog(s.walker, s.mind);
  if (s.mind.mood === 'held') return { heading, action: 'held' };
  if (s.flight) return { heading, action: 'fall' };
  if (s.beat) return { heading, action: s.beat.kind };
  return { heading, action };
}

/**
 * The room the play needs: where the window goes for the menu and for a sequence, how the camera keeps the dog at the
 * same place on the screen in it, and the throw. Points of the screen, y down. No DOM and no window here.
 */
import { flingThrow, type Point as Point3 } from '@tarry/pet/dog3d';
import type { Point } from './carry';
import { LENS, type DogView } from './dogView';
import { walkRange, type Perch } from './perch';

export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The menu, in px. It stands beside the dog's window, its lower edge `up` over that of the window. */
export const MENU = { width: 168, height: 156, gap: 6, up: 36 };

/** The stage reaches this far to each side of the dog, at the least and at the most, in px. */
export const SIDE = { least: 320, most: 620 };
/** High enough for the highest throw. */
export const STAGE_HEIGHT = 420;
/** Beyond the ends of where the dog's middle may go: its own half length, and some. */
const MARGIN = 115;
/** In a sequence the camera goes this many times further back with a longer lens, so that a dog far to one side is not stretched. */
export const STAGE_BACK = 4;
/** Most pixels drawn for the stage. */
const PIXELS = 2_400_000;

const within = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** Where the dog's middle may go on what it stands on. */
export function floorRange(perch: Perch | null, area: Frame, dogWidth: number): { min: number; max: number } {
  return perch ? walkRange(perch, dogWidth) : { min: area.x + dogWidth / 2, max: area.x + area.width - dogWidth / 2 };
}

/**
 * The window with the menu beside the dog: to the right unless the screen ends there. The dog's window is inside it,
 * on the same lower edge. It is higher than that where the menu is, and the menu comes down (`up`) where the screen
 * ends above.
 */
export function menuFrame(small: Frame, area: Frame): { frame: Frame; side: 'left' | 'right'; up: number } {
  const more = MENU.width + MENU.gap;
  const side = small.x + small.width + more <= area.x + area.width ? 'right' : 'left';
  const bottom = small.y + small.height;
  const up = within(bottom - area.y - MENU.height, 0, MENU.up);
  const height = Math.max(small.height, up + MENU.height);
  const x = side === 'right' ? small.x : small.x - more;
  return { side, up, frame: { x, y: bottom - height, width: small.width + more, height } };
}

/**
 * The wide window of a sequence. Its lower edge is that of the dog's own window, so the floor stays where it is, and
 * it holds that window whole. Kept to the screen otherwise.
 */
export function stageFrame(small: Frame, area: Frame, floor: { min: number; max: number }): Frame {
  const dog = small.x + small.width / 2;
  const reach = (end: number, way: 1 | -1) => within(way * (end - dog) + MARGIN, SIDE.least, SIDE.most);
  const left = Math.min(small.x, Math.max(area.x, dog - reach(floor.min, -1)));
  const right = Math.max(small.x + small.width, Math.min(area.x + area.width, dog + reach(floor.max, 1)));
  const bottom = small.y + small.height;
  const height = within(bottom - area.y, small.height, STAGE_HEIGHT);
  const x = Math.round(left);
  return { x, y: Math.round(bottom - height), width: Math.round(right) - x, height: Math.round(height) };
}

/** Where the canvas has to be in the small window and in the grown one, from their left edges, to stay put on the screen. */
export function canvasShift(canvasX: number, small: Frame, grown: Frame): { smallLeft: number; wideLeft: number } {
  return { smallLeft: canvasX - small.x, wideLeft: canvasX - grown.x };
}

export interface CanvasView {
  width: number;
  height: number;
  /** Where the camera looks straight at, in px of the canvas. */
  principal: Point;
  /** How many times further back than for the small window. */
  back: number;
}

export const smallView = (size: number): CanvasView => ({ width: size, height: size, principal: { x: size / 2, y: size / 2 }, back: 1 });

/** The stage in which the dog is seen exactly where the small window had it. */
export function stageViewFor(frame: Frame, small: Frame, back = 1): CanvasView {
  return {
    width: frame.width,
    height: frame.height,
    principal: { x: small.x - frame.x + small.width / 2, y: small.y - frame.y + small.height / 2 },
    back,
  };
}

/** The camera for a canvas: the same dog, the same size and angle, whatever the canvas. */
export function cameraFor(view: DogView, size: number, canvas: CanvasView) {
  const target = { x: 0, y: view.middle, z: 0 };
  const { owner } = view;
  const position = {
    x: 0,
    y: target.y + (owner.y - target.y) * canvas.back,
    z: target.z + (owner.z - target.z) * canvas.back,
  };
  // The focal length in px of the small window, times how much further back.
  const focal = (size / 2 / Math.tan((LENS * Math.PI) / 360)) * canvas.back;
  const full = {
    width: 2 * Math.max(canvas.principal.x, canvas.width - canvas.principal.x),
    height: 2 * Math.max(canvas.principal.y, canvas.height - canvas.principal.y),
  };
  return {
    position,
    target,
    fov: (2 * Math.atan(full.height / 2 / focal) * 180) / Math.PI,
    aspect: full.width / full.height,
    full,
    offset: { x: full.width / 2 - canvas.principal.x, y: full.height / 2 - canvas.principal.y },
    near: 1,
    far: 40 * canvas.back,
  };
}

/** Pixels drawn for each point of a canvas: two, as in the small window, fewer when it is very wide. */
export function pixelRatioFor(width: number, height: number): number {
  return Math.min(2, Math.max(1, Math.sqrt(PIXELS / (width * height))));
}

/**
 * Where a thrown boomerang may come down, in the dog's world. `dogX` is the dog's middle on the screen, which is
 * where the world's x is 0.
 */
export function throwBounds(
  floor: { min: number; max: number },
  stage: Frame,
  dogX: number,
  pointsPerUnit: number,
  reach: number,
): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const low = Math.max(floor.min, stage.x + MARGIN / 2);
  const high = Math.min(floor.max, stage.x + stage.width - MARGIN / 2);
  return {
    minX: Math.min(0, (low - dogX) / pointsPerUnit),
    maxX: Math.max(0, (high - dogX) / pointsPerUnit),
    // Only a little depth: the desktop has none to run into.
    minZ: -0.8,
    maxZ: reach,
  };
}

/** Slower than this at the release, in px per second, and it was not thrown. */
export const WEAK_FLICK = 250;
/** Only what the pointer did in this last time counts, in ms. */
const FLICK_MS = 90;

export interface Sample {
  x: number;
  y: number;
  /** ms */
  t: number;
}

/** How fast the pointer was going when the button came up at `now`, in px per second, y down. */
export function flickOf(samples: Sample[], now: number): Point {
  const recent = samples.filter((s) => now - s.t <= FLICK_MS);
  const first = recent[0];
  const last = recent[recent.length - 1];
  if (!first || !last || last.t - first.t < 8) return { x: 0, y: 0 };
  const seconds = (last.t - first.t) / 1000;
  return { x: (last.x - first.x) / seconds, y: (last.y - first.y) / seconds };
}

/** A mouse is quicker than a finger: this share of it is thrown. */
const MOUSE = 0.5;
/** How much of the throw goes away from the viewer. */
const DEPTH = 0.15;

/**
 * The flick as a throw, mostly sideways, or null if it was too weak. Straight up, it goes to the side with more room.
 */
export function throwOf(flick: Point, pointsPerUnit: number, room: { left: number; right: number }): Point3 | null {
  const speed = Math.hypot(flick.x, flick.y);
  if (speed < WEAK_FLICK) return null;
  const way = Math.abs(flick.x) > 0.2 * speed ? Math.sign(flick.x) : room.right >= room.left ? 1 : -1;
  // `flingThrow` throws away from the viewer what is flicked upward: asked with the side as that way, it is sideways.
  const velocity = flingThrow({ x: 0, y: -speed * MOUSE }, { pointsPerUnit, depth: way > 0 ? '+x' : '-x' });
  return { x: velocity.x, y: velocity.y, z: -DEPTH * Math.abs(velocity.x) };
}

export interface Circle {
  x: number;
  y: number;
  radius: number;
}

export const inFrame = (at: Point, f: Frame) => at.x >= f.x && at.x < f.x + f.width && at.y >= f.y && at.y < f.y + f.height;
export const inCircle = (at: Point, c: Circle) => Math.hypot(at.x - c.x, at.y - c.y) <= c.radius;

/** Whether the window takes the pointer there, and does not let it through. All in the same coordinates. */
export function takesPointer(at: Point, parts: { menu: Frame | null; prop: Circle | null; dog: () => boolean }): boolean {
  return (parts.menu !== null && inFrame(at, parts.menu)) || (parts.prop !== null && inCircle(at, parts.prop)) || parts.dog();
}

/**
 * The puppy turns around as a run of views: the rig from the side, a drawn three-quarter view, the drawn front,
 * the three-quarter mirrored, and the rig mirrored. `facing` (1 right, -1 left, even over time) picks from
 * them, so a turn the other way runs the same views backwards.
 */
import turn from '@tarry/pet/assets/turn/turn.json';
import { TURN_SECONDS } from './walker';

export interface TurnLayer {
  /** `side` is the rig, the others are sprites. */
  view: 'side' | 'quarter' | 'front';
  mirrored: boolean;
  /** Share of the picture. The layers of one moment add up to 1. */
  alpha: number;
}

/** Seconds two neighbouring views are blended over. */
export const FADE_SECONDS = 0.04;

const SEQUENCE: Omit<TurnLayer, 'alpha'>[] = [
  { view: 'side', mirrored: false },
  { view: 'quarter', mirrored: false },
  { view: 'front', mirrored: false },
  { view: 'quarter', mirrored: true },
  { view: 'side', mirrored: true },
];
/** When each view hands over to the next, in seconds from facing right. */
const HANDOVERS = [0.03, 0.16, 0.29, 0.42];

export function turnView(facing: number): TurnLayer[] {
  const time = ((1 - facing) / 2) * TURN_SECONDS;
  let i = 0;
  while (i < HANDOVERS.length && time >= HANDOVERS[i]! + FADE_SECONDS / 2) i++;
  const next = i < HANDOVERS.length ? (time - (HANDOVERS[i]! - FADE_SECONDS / 2)) / FADE_SECONDS : 0;
  if (next <= 0) return [{ ...SEQUENCE[i]!, alpha: 1 }];
  return [
    { ...SEQUENCE[i]!, alpha: 1 - next },
    { ...SEQUENCE[i + 1]!, alpha: next },
  ];
}

/**
 * Where the standing rig touches the ground at this growth, in skeleton units from its root bone: `anchor`
 * is its centre of mass, which every view shares and mirrors about, `ground` its lowest paint (y up).
 */
export function rigRest(growth: number): { anchor: number; ground: number } {
  const { rig } = turn;
  const after = rig.findIndex((r) => r.growth >= growth);
  const b = rig[after < 0 ? rig.length - 1 : after]!;
  const a = rig[Math.max(0, (after < 0 ? rig.length : after) - 1)]!;
  const share = b.growth > a.growth ? (growth - a.growth) / (b.growth - a.growth) : 0;
  return { anchor: a.anchor + (b.anchor - a.anchor) * share, ground: a.ground + (b.ground - a.ground) * share };
}

/**
 * The corners of a sprite in skeleton units (y up), standing where the rig stands. The renderer's zoom, which
 * includes `player.scale`, sizes it together with the rig. `left` is the picture's left edge even when that
 * is greater than `right`, as it is mirrored.
 */
export function spriteRect(view: 'quarter' | 'front', growth: number, mirrored: boolean) {
  const { width, height, ground, anchor, unitsPerPixel } = turn.views[view];
  const rest = rigRest(growth);
  const side = mirrored ? -1 : 1;
  const left = rest.anchor - side * anchor * unitsPerPixel;
  const top = rest.ground + ground * unitsPerPixel;
  return { left, right: left + side * width * unitsPerPixel, top, bottom: top - height * unitsPerPixel };
}

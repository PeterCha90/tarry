/**
 * How fast the walk animation carries the body, read from the animation itself, so that the window moves
 * at that pace and planted paws stay where they are.
 */
import type { PetPlayer } from '@tarry/pet';

/** Times one loop of the walk is sampled. */
const SAMPLES = 80;
/** A sole this close to its lowest point, in skeleton units, is on the ground. */
const GROUNDED = 3;

/**
 * Skeleton units per second the ground passes under a paw that stands, at this growth and at normal
 * animation speed. Plays the walk on `scratch`, so not the player that is on screen.
 */
export function strideSpeed(scratch: PetPlayer, growth: number): number {
  const { animations } = scratch.skeleton as { animations: { name: string; duration: number }[] };
  const dt = animations.find((a) => a.name === 'walk')!.duration / SAMPLES;
  scratch.setGrowth(growth);
  scratch.play('walk', true);
  scratch.update(0);
  const frames: [number, number][][][] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    frames.push(scratch.quads().flatMap((quad) => (quad.attachment.name.startsWith('leg_') ? [quad.positions] : [])));
    scratch.update(dt);
  }

  // The sole is the lowest point of a leg's picture. On some legs that point is on the unpainted rim of the
  // mesh and barely stays down, so the leg whose point stays down longest is the one to believe.
  let best: number[] = [];
  frames[0]!.forEach((rest, leg) => {
    const sole = rest.reduce((low, point, i) => (point[1] < rest[low]![1] ? i : low), 0);
    const path = frames.map((frame) => frame[leg]![sole]!);
    const floor = Math.min(...path.map(([, y]) => y)) + GROUNDED;
    const speeds = path.slice(1).flatMap(([x, y], i) => {
      const [fromX, fromY] = path[i]!;
      return y < floor && fromY < floor ? [(fromX - x) / dt] : [];
    });
    if (speeds.length > best.length) best = speeds;
  });
  return best.sort((a, b) => a - b)[best.length >> 1]!;
}

/** Full walking speed on screen, in px/s, of a pet drawn at `zoom` px per skeleton unit. */
export const walkPace = (stride: number, zoom: number) => stride * zoom;

/** Playback rate of the walk animation while the pet moves `speed` (0..1) of `pace` px/s. */
export const walkRate = (speed: number, pace: number, stride: number, zoom: number) => (speed * pace) / (stride * zoom);

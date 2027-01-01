import { describe, expect, it } from 'vitest';
import { PetPlayer } from '@tarry/pet';
import atlas from '@tarry/pet/assets/puppy.atlas?raw';
import skeleton from '@tarry/pet/assets/puppy.json?raw';
import { baseZoom } from './PetCanvas';
import { strideSpeed, walkPace, walkRate } from './stride';
import { ADULT_WIDTH, stepWalker, type WalkerState } from './walker';

const load = (growth: number) => PetPlayer.load({ skeleton, atlas }, { skin: 'dog-03', growth });

const walking: WalkerState = { x: 100, dir: 1, facing: 1, speed: 1, phase: 'walking', t: 0, duration: 60, turn: false };

describe('walking pace', () => {
  it('is about 65 px/s for a grown pet', () => {
    const pace = walkPace(strideSpeed(load(1), 1), baseZoom(ADULT_WIDTH));
    expect(pace).toBeGreaterThan(60);
    expect(pace).toBeLessThan(70);
  });

  it.each([0, 0.5, 1])('plays the walk at rate 1 at full speed, and planted paws stay put, at growth %d', (growth) => {
    const player = load(growth);
    const zoom = baseZoom(ADULT_WIDTH) * player.scale;
    const stride = strideSpeed(load(growth), growth);
    const pace = walkPace(stride, zoom);
    expect(walkRate(1, pace, stride, zoom)).toBeCloseTo(1, 10);
    expect(walkRate(0.5, pace, stride, zoom)).toBeCloseTo(0.5, 10);

    // As the window does it: move the walker and play the animation, then see where a paw is on screen.
    player.play('walk', true);
    player.update(0);
    let walker = walking;
    const legOf = () => player.quads().find((q) => q.attachment.name === 'leg_bl')!.positions;
    // the sole of the near hind leg: the same point of its mesh all the way through
    const sole = legOf().reduce((low, point, i, all) => (point[1] < all[low]![1] ? i : low), 0);
    const paw: { x: number; y: number }[] = [];
    for (let i = 0; i < 96; i++) {
      walker = stepWalker(walker, 1 / 60, { width: 2000 }, { width: ADULT_WIDTH * player.scale, pace }, () => 0.5);
      player.update(walkRate(walker.speed, pace, stride, zoom) / 60);
      const [x, y] = legOf()[sole]!;
      paw.push({ x: walker.x + x * zoom, y });
    }
    const floor = Math.min(...paw.map((p) => p.y)) + 3;
    const slides = paw.slice(1).flatMap((p, i) => (p.y < floor && paw[i]!.y < floor ? [Math.abs(p.x - paw[i]!.x)] : []));
    expect(slides.length).toBeGreaterThan(30);
    // a sliding paw would move with the window, by pace / 60 each frame
    expect(slides.sort((a, b) => a - b)[slides.length >> 1]!).toBeLessThan(pace / 60 / 20);
  });
});

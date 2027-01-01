import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import turn from '@tarry/pet/assets/turn/turn.json';
import { rigRest, spriteRect, turnView } from './turn';
import { stepWalker, TURN_SECONDS, type WalkerState } from './walker';

// vitest runs from apps/pc
const petPackage = join(process.cwd(), '../../packages/pet');
const sharp = createRequire(join(petPackage, 'package.json'))('sharp');
// The same measure of a picture and of the standing rig that built the sprites.
const build = await import(/* @vite-ignore */ join(petPackage, 'scripts/build-turn.mjs'));

const picture = async (view: 'quarter' | 'front') => {
  const file = join(petPackage, `assets/turn/${view}.png`);
  const { data, info } = await sharp(file).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });
  return { ...build.painted(data, info.width, info.height), width: info.width as number, height: info.height as number };
};

const name = (facing: number) =>
  turnView(facing)
    .map((l) => l.view + (l.mirrored ? ' mirrored' : ''))
    .join(' + ');

/** The views of one whole turn at 240 fps, in the order they show, blends left out. */
function viewsOfATurn(dir: 1 | -1) {
  let s: WalkerState = { x: 400, dir, facing: dir, target: -dir, speed: 0, phase: 'turning', t: 0, duration: 0, stop: 'edge', untilRest: 100, untilGlance: 100 };
  const seen = [name(s.facing)];
  const seconds = new Map<string, number>();
  while (s.phase === 'turning') {
    s = stepWalker(s, 1 / 240, { width: 1000 }, { width: 170, pace: 65 }, () => 0.5);
    const layers = turnView(s.facing);
    const main = layers.reduce((a, b) => (b.alpha > a.alpha ? b : a));
    const label = main.view + (main.mirrored ? ' mirrored' : '');
    if (seen.at(-1) !== label) seen.push(label);
    seconds.set(label, (seconds.get(label) ?? 0) + 1 / 240);
  }
  return { seen, seconds };
}

const ORDER = ['side', 'quarter', 'front', 'quarter mirrored', 'side mirrored'];

describe('turnView', () => {
  it('goes from the right side through the front to the left side', () => {
    expect(viewsOfATurn(1).seen).toEqual(ORDER);
  });

  it('runs the views backwards when turning from left to right', () => {
    expect(viewsOfATurn(-1).seen).toEqual([...ORDER].reverse());
  });

  it('gives the drawn views about the same time', () => {
    const { seconds } = viewsOfATurn(1);
    for (const view of ['quarter', 'front', 'quarter mirrored']) expect(Math.abs(seconds.get(view)! - 0.13)).toBeLessThan(0.01);
  });

  it('shows only the side view when not turning', () => {
    expect(turnView(1)).toEqual([{ view: 'side', mirrored: false, alpha: 1 }]);
    expect(turnView(-1)).toEqual([{ view: 'side', mirrored: true, alpha: 1 }]);
  });

  it('always shows one whole dog, blending only neighbours', () => {
    let blended = 0;
    for (let i = 0; i <= 2000; i++) {
      const layers = turnView(1 - i / 1000);
      expect(layers.reduce((sum, l) => sum + l.alpha, 0)).toBeCloseTo(1);
      for (const l of layers) {
        expect(l.alpha).toBeGreaterThan(0);
        expect(l.alpha).toBeLessThanOrEqual(1);
      }
      if (layers.length === 2) blended++;
    }
    // four handovers of 40 ms each
    expect((blended / 2000) * TURN_SECONDS).toBeCloseTo(0.16, 2);
  });
});

describe('the sprites of the turn', () => {
  it('have the sizes turn.json says', async () => {
    for (const view of ['quarter', 'front'] as const) {
      const { width, height } = await picture(view);
      expect({ width, height }).toEqual({ width: turn.views[view].width, height: turn.views[view].height });
    }
  });

  it.each([0, 0.5, 1])('stand where the rig stands at growth %d', async (growth) => {
    // CSS px per skeleton unit at this growth, as PetCanvas draws a 170 px window
    const zoom = ((170 / 2 - 3) / 457) * (0.6 + 0.4 * growth);
    const rig = await build.rigRest(growth);
    for (const view of ['quarter', 'front'] as const) {
      const art = await picture(view);
      for (const mirrored of [false, true]) {
        const rect = spriteRect(view, growth, mirrored);
        const x = rect.left + ((rect.right - rect.left) * art.centre) / art.width;
        const y = rect.top - ((rect.top - rect.bottom) * art.bottom) / art.height;
        expect(Math.abs(x - rig.anchor) * zoom).toBeLessThan(1);
        expect(Math.abs(y - rig.ground) * zoom).toBeLessThan(1);
      }
    }
    // the rig is mirrored about that same anchor, so it stays put too
    expect(Math.abs(rigRest(growth).anchor - rig.anchor) * zoom).toBeLessThan(1);
  });

  it('are as tall as the grown rig', async () => {
    const rig = await build.rigRest(1);
    for (const view of ['quarter', 'front'] as const) {
      const art = await picture(view);
      expect(Math.abs((art.bottom - art.top) * turn.views[view].unitsPerPixel - rig.height)).toBeLessThan(6);
    }
  });
});

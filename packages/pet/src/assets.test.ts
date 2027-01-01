import { existsSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, test } from 'vitest';
import { parseAtlas, PetPlayer, type PetAssets } from './index.js';

const asset = (name: string) => new URL(`../assets/${name}`, import.meta.url);
const readAssets = (): PetAssets => ({
  skeleton: readFileSync(asset('puppy.json'), 'utf8'),
  atlas: readFileSync(asset('puppy.atlas'), 'utf8'),
});
const load = (growth: number) => PetPlayer.load(readAssets(), { skin: 'dog-03', growth });

const LEGS = ['fl', 'fr', 'bl', 'br'] as const;
type Leg = (typeof LEGS)[number];
type Point = { x: number; y: number };

interface Posed {
  skeleton: { boneIndex(name: string): number; bones: { length: number }[] };
  pose: { world: { apply(point: [number, number]): [number, number] }[] };
}

/** World position of a point on a bone: 0 is its joint, 1 its tip. */
function onBone(p: PetPlayer, name: string, at: 0 | 1): Point {
  const { skeleton, pose } = p as unknown as Posed;
  const index = skeleton.boneIndex(name);
  const [x, y] = pose.world[index]!.apply([skeleton.bones[index]!.length * at, 0]);
  return { x, y };
}
const joint = (p: PetPlayer, name: string) => onBone(p, name, 0);
/** The bottom of a foot: a front leg ends in its shin, a hind leg in the toes it rolls off. */
const sole = (p: PetPlayer, leg: Leg) => onBone(p, `${leg === 'bl' || leg === 'br' ? 'paw' : 'shin'}_${leg}`, 1);

/** Length of the legs compared to the adult's. */
const legScale = (growth: number) => 0.611 + 0.389 * growth;
/** The far hind paw is painted 9px higher than the near one, because it stands further away. */
const groundOf = (leg: Leg, growth: number) => (leg === 'br' ? 9 * legScale(growth) : 0);

/** Size of the box around what one slot's attachment draws. */
function drawnSize(p: PetPlayer, attachment: string): { width: number; height: number } {
  const quad = p.quads().find((q) => q.attachment.name === attachment)!;
  const xs = quad.positions.map(([x]) => x);
  const ys = quad.positions.map(([, y]) => y);
  return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

interface MeshQuad {
  image: string;
  triangles: number[];
  positions: [number, number][];
  uvs: [number, number][];
}
interface AtlasPage {
  regions: { name: string; x: number; y: number; width: number; height: number }[];
}

/** Shares of a triangle's three corners: a fine grid of points over it. */
const SPREAD = Array.from({ length: 7 }, (_, a) => Array.from({ length: 7 - a }, (_, b) => [a / 6, b / 6, (6 - a - b) / 6])).flat();

const STEP = 0.05;
const WALK_STEPS = 16; // 0.8 s

/** Where each sole is at every step of one walk cycle, both ends included. */
function walkSoles(growth: number): Record<Leg, Point[]> {
  const p = load(growth);
  p.play('walk', true);
  const path: Record<Leg, Point[]> = { fl: [], fr: [], bl: [], br: [] };
  for (let i = 0; i <= WALK_STEPS; i++) {
    p.update(i === 0 ? 0 : STEP);
    for (const leg of LEGS) path[leg].push(sole(p, leg));
  }
  return path;
}

describe('exported puppy', () => {
  test('loads with the agreed names', () => {
    const p = load(0.5);
    expect(p.skins).toContain('dog-03');
    expect(p.animations).toEqual(expect.arrayContaining(['idle', 'walk', 'age']));
    const { animations } = p.skeleton as { animations: { name: string; duration: number }[] };
    const durations = Object.fromEntries(animations.map((a) => [a.name, a.duration]));
    expect(durations).toMatchObject({ idle: 2, walk: 0.8, age: 1 });
    expect(readAssets().atlas).toMatch(/^puppy\.png$/m);
    expect(existsSync(asset('puppy.png'))).toBe(true);
  });

  test('a newborn has a bigger head and shorter legs than an adult', () => {
    const proportions = (growth: number) => {
      const p = load(growth);
      const bodyLength = joint(p, 'chest').x - joint(p, 'hip').x;
      const legLength = joint(p, 'thigh_fl').y - sole(p, 'fl').y;
      return {
        bodyLength,
        head: drawnSize(p, 'head').height / bodyLength,
        headOnScreen: drawnSize(p, 'head').height * p.scale,
        leg: legLength / bodyLength,
      };
    };
    const newborn = proportions(0);
    const adult = proportions(1);
    expect(newborn.head / adult.head).toBeGreaterThan(1.3);
    expect(newborn.leg / adult.leg).toBeLessThan(0.85);
    // On screen, where the whole puppy is drawn smaller, the head must still grow visibly.
    expect(newborn.headOnScreen / adult.headOnScreen).toBeLessThan(0.75);
    expect(newborn.bodyLength / adult.bodyLength).toBeCloseTo(0.8, 1);
  });

  test.each([0, 0.5, 1])('stands on the ground line at growth %d', (growth) => {
    const p = load(growth);
    for (const leg of LEGS) expect(Math.abs(sole(p, leg).y - groundOf(leg, growth)), leg).toBeLessThan(3);
  });

  test('walk moves all four feet and returns to its start after one loop', () => {
    const path = walkSoles(1);
    for (const leg of LEGS) {
      const xs = path[leg].map((point) => point.x);
      expect(Math.max(...xs) - Math.min(...xs), leg).toBeGreaterThan(80);
    }

    // Stop just before the loop wraps: at 0.8 s the player is back at time 0, whatever the last keys say.
    const p = load(1);
    p.play('walk', true);
    p.update(0);
    const start = LEGS.map((leg) => sole(p, leg));
    for (let i = 0; i < 7; i++) p.update(0.1); // one update advances at most 0.1 s
    p.update(0.1 - 1e-4);
    LEGS.forEach((leg, i) => {
      const end = sole(p, leg);
      expect(Math.hypot(end.x - start[i]!.x, end.y - start[i]!.y), leg).toBeLessThan(0.5);
    });
  });

  test.each([0, 0.5, 1])('walk keeps the feet near the ground at growth %d', (growth) => {
    const path = walkSoles(growth);
    for (const leg of LEGS) {
      const ys = path[leg].map((point) => point.y);
      expect(Math.min(...ys), leg).toBeGreaterThan(-1);
      expect(Math.max(...ys), leg).toBeGreaterThan(5);
      expect(Math.max(...ys), leg).toBeLessThan(60);
    }
  });

  test('the feet land one after another: hind, fore of the same side, other hind, other fore', () => {
    const steps = 80;
    const landings = LEGS.map((leg) => {
      const p = load(1);
      p.play('walk', true);
      p.update(0);
      const xs: number[] = [];
      for (let i = 0; i < steps; i++) {
        xs.push(sole(p, leg).x);
        p.update(0.8 / steps);
      }
      // A foot lands where it is furthest forward.
      return [leg, xs.indexOf(Math.max(...xs)) / steps] as const;
    });
    const at = Object.fromEntries(landings) as Record<Leg, number>;
    const after = (leg: Leg) => (at[leg] - at.bl + 1) % 1;
    expect(Math.abs(after('fl') - 0.25)).toBeLessThan(0.06);
    expect(Math.abs(after('br') - 0.5)).toBeLessThan(0.06);
    expect(Math.abs(after('fr') - 0.75)).toBeLessThan(0.06);
  });

  test.each([0, 0.5, 1])('a planted foot stays where it is on the ground at growth %d', (growth) => {
    const speed = 220 + 140 * growth; // how fast the PC moves the body, see apps/pc/src/pet/PetSpikeWindow.tsx
    const step = 0.0125;
    for (const leg of LEGS) {
      const p = load(growth);
      p.play('walk', true);
      p.update(0);
      let longest: number[] = [];
      let current: number[] = [];
      // Two cycles, so that one whole step is seen from landing to lifting.
      for (let i = 0; i < 128; i++) {
        const { x, y } = sole(p, leg);
        // The end of a straight front leg rises while the leg leans, and its paw tips to keep touching.
        const planted = y - groundOf(leg, growth) < (leg.startsWith('b') ? 1 : 8);
        current = planted ? [...current, x + speed * step * i] : [];
        if (current.length > longest.length) longest = current;
        p.update(step);
      }
      expect(longest.length * step, `${leg} seconds on the ground`).toBeGreaterThan(leg.startsWith('b') ? 0.45 : 0.3);
      expect(Math.max(...longest) - Math.min(...longest), `${leg} slides`).toBeLessThan(3);
    }
  });

  test.each([0, 0.5, 1])('no painted part of a hind leg goes below the ground at growth %d', async (growth) => {
    const [page] = parseAtlas(readAssets().atlas).pages as unknown as AtlasPage[];
    const { data, info } = await sharp(readFileSync(asset('puppy.png'))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const p = load(growth);
    p.play('walk', true);
    p.update(0);
    for (let i = 0; i < 32; i++) {
      for (const leg of ['bl', 'br']) {
        const quad = p.quads().find((q) => q.attachment.name === `leg_${leg}`)! as unknown as MeshQuad;
        const region = page!.regions.find((r) => r.name === quad.image)!;
        let lowest = Infinity;
        for (let t = 0; t < quad.triangles.length; t += 3) {
          const corners = quad.triangles.slice(t, t + 3);
          // Only solid fur counts, so look up the picture at points spread over each triangle.
          for (const mix of SPREAD) {
            const blend = (of: [number, number][], axis: 0 | 1) => corners.reduce((sum, c, k) => sum + of[c]![axis] * mix[k]!, 0);
            const px = Math.floor(region.x + blend(quad.uvs, 0) * region.width);
            const py = Math.floor(region.y + blend(quad.uvs, 1) * region.height);
            if ((data[(py * info.width + px) * 4 + 3] ?? 0) > 128) lowest = Math.min(lowest, blend(quad.positions, 1));
          }
        }
        expect(lowest, `leg_${leg} at ${(i * 0.025).toFixed(3)}s`).toBeGreaterThan(-1);
      }
      p.update(0.025);
    }
  });

  test('a hind leg folds at the knee to swing, and its hock gives under weight and opens to push off', () => {
    for (const [leg, start] of [['bl', 0], ['br', 0.4]] as const) {
      const bend = (time: number) => {
        const p = load(1);
        p.play('walk', true);
        for (let left = time; left > 1e-9; left -= 0.05) p.update(Math.min(left, 0.05));
        const points = [`thigh_${leg}`, `shin_${leg}`, `hock_${leg}`, `paw_${leg}`].map((name) => joint(p, name));
        const angle = (a: Point, b: Point, c: Point) => {
          const turn = Math.atan2(a.y - b.y, a.x - b.x) - Math.atan2(c.y - b.y, c.x - b.x);
          return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * (180 / Math.PI);
        };
        return { knee: angle(points[0]!, points[1]!, points[2]!), hock: angle(points[1]!, points[2]!, points[3]!) };
      };
      const carrying = bend((start + 0.1) % 0.8);
      const pushing = bend((start + 0.45) % 0.8);
      const swinging = bend((start + 0.625) % 0.8);
      expect(pushing.knee - swinging.knee, `${leg} knee`).toBeGreaterThan(20);
      expect(pushing.hock - carrying.hock, `${leg} hock`).toBeGreaterThan(20);
    }
  });

  test('idle blinks once and opens the eye again', () => {
    const p = load(1);
    p.play('idle', true);
    const eyes: string[] = [];
    for (let i = 0; i < 40; i++) {
      p.update(STEP);
      const eye = p.quads().map((q) => q.attachment.name).find((name) => name.startsWith('eye_'))!;
      if (eyes.at(-1) !== eye) eyes.push(eye);
    }
    expect(eyes).toEqual(['eye_open', 'eye_closed', 'eye_open']);
  });
});

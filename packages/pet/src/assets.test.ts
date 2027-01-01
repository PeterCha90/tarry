import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { PetPlayer, type PetAssets } from './index.js';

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
const sole = (p: PetPlayer, leg: Leg) => onBone(p, `shin_${leg}`, 1);

/** Size of the box around what one slot's attachment draws. */
function drawnSize(p: PetPlayer, attachment: string): { width: number; height: number } {
  const quad = p.quads().find((q) => q.attachment.name === attachment)!;
  const xs = quad.positions.map(([x]) => x);
  const ys = quad.positions.map(([, y]) => y);
  return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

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
    for (const leg of LEGS) expect(Math.abs(sole(p, leg).y), leg).toBeLessThan(3);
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

  test.each([0, 1])('walk keeps the feet near the ground at growth %d', (growth) => {
    const path = walkSoles(growth);
    for (const leg of LEGS) {
      const ys = path[leg].map((point) => point.y);
      expect(Math.min(...ys), leg).toBeGreaterThan(-8);
      expect(Math.max(...ys), leg).toBeGreaterThan(5);
      expect(Math.max(...ys), leg).toBeLessThan(60);
    }
  });

  test('diagonal legs step together, and the two pairs take turns', () => {
    const path = walkSoles(1);
    // How far a foot is from the middle of its own stride.
    const swing = (leg: Leg) => {
      const xs = path[leg].map((point) => point.x);
      const middle = (Math.max(...xs) + Math.min(...xs)) / 2;
      return xs.map((x) => x - middle);
    };
    const together = (a: Leg, b: Leg) => swing(a).reduce((sum, x, i) => sum + x * swing(b)[i]!, 0);
    expect(together('fl', 'br')).toBeGreaterThan(0);
    expect(together('fr', 'bl')).toBeGreaterThan(0);
    expect(together('fl', 'fr')).toBeLessThan(0);
    expect(together('bl', 'br')).toBeLessThan(0);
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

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
/** The toes a leg rolls off: the tip of its paw bone. */
const sole = (p: PetPlayer, leg: Leg) => onBone(p, `paw_${leg}`, 1);

const JOINTS: Record<Leg, string[]> = {
  fl: ['upper_fl', 'fore_fl', 'wrist_fl', 'paw_fl'],
  fr: ['upper_fr', 'fore_fr', 'wrist_fr', 'paw_fr'],
  bl: ['thigh_bl', 'shin_bl', 'hock_bl', 'paw_bl'],
  br: ['thigh_br', 'shin_br', 'hock_br', 'paw_br'],
};
const GROWTHS = [0, 0.5, 1];
/** The ground speed the flat puppy's walk was drawn for, in skeleton units per second (the apps show the 3D model now). */
const walkSpeed = (growth: number) => 220 + 140 * growth;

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

const quadOf = (p: PetPlayer, leg: Leg) => p.quads().find((q) => q.attachment.name === `leg_${leg}`)! as unknown as MeshQuad;

/** Gives the places of a posed picture's solid fur: points spread over its triangles, those below `top` only. */
async function painter() {
  const [page] = parseAtlas(readAssets().atlas).pages as unknown as AtlasPage[];
  const { data, info } = await sharp(readFileSync(asset('puppy.png'))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return ({ image, triangles, positions, uvs }: MeshQuad, top = Infinity) => {
    const region = page!.regions.find((r) => r.name === image)!;
    const points: [number, number][] = [];
    for (let t = 0; t < triangles.length; t += 3) {
      const corners = triangles.slice(t, t + 3);
      if (Math.min(...corners.map((c) => positions[c]![1])) > top) continue;
      for (const mix of SPREAD) {
        const blend = (of: [number, number][], axis: 0 | 1) => corners.reduce((sum, c, k) => sum + of[c]![axis] * mix[k]!, 0);
        const px = Math.floor(region.x + blend(uvs, 0) * region.width);
        const py = Math.floor(region.y + blend(uvs, 1) * region.height);
        if ((data[(py * info.width + px) * 4 + 3] ?? 0) > 128) points.push([blend(positions, 0), blend(positions, 1)]);
      }
    }
    return points;
  };
}

const joints = (p: PetPlayer, leg: Leg) => [...JOINTS[leg].map((name) => joint(p, name)), sole(p, leg)];

/** Direction of the bone that starts at joint `i`, in radians. */
const direction = (points: Point[], i: number) => Math.atan2(points[i + 1]!.y - points[i]!.y, points[i + 1]!.x - points[i]!.x);

/** How far the leg bends at joint `i`, in degrees: 0 is straight, positive when the joint points forward. */
function bendAt(points: Point[], i: number): number {
  const turn = direction(points, i) - direction(points, i - 1);
  return -Math.atan2(Math.sin(turn), Math.cos(turn)) * (180 / Math.PI);
}

/** Width of the painted leg across joint `i`, along the line that halves its angle: the unbroken fur around it. */
function widthAt(fur: [number, number][], points: Point[], i: number): number {
  const [before, after] = [direction(points, i - 1), direction(points, i)];
  const along = Math.atan2(Math.sin(before) + Math.sin(after), Math.cos(before) + Math.cos(after));
  const [cos, sin] = [Math.cos(along), Math.sin(along)];
  const bins = new Set<number>();
  for (const [x, y] of fur) {
    const [dx, dy] = [x - points[i]!.x, y - points[i]!.y];
    if (Math.abs(dx * cos + dy * sin) < 2.5) bins.add(Math.round((dy * cos - dx * sin) / 2));
  }
  const edge = (side: 1 | -1) => {
    let at = 0;
    while (bins.has(at + side) || bins.has(at + 2 * side)) at += side;
    return at;
  };
  return (edge(1) - edge(-1)) * 2;
}

const CYCLE = 160;
/** When each foot lands, as part of the cycle. */
const LANDS: Record<Leg, number> = { bl: 0, fl: 0.25, br: 0.5, fr: 0.75 };

interface Frame {
  /** Every joint from the top of the leg down, and the toes. */
  legs: Record<Leg, Point[]>;
  body: Record<string, number>;
}

/** One walk cycle in even steps, once the tail and ear have settled into the rhythm. */
function walkCycle(growth: number): Frame[] {
  const p = load(growth);
  p.play('walk', true);
  const step = 0.8 / CYCLE;
  for (let i = 0; i < 3 * CYCLE; i++) p.update(step);
  const { skeleton, pose } = p as unknown as Posed;
  const angle = (name: string) => {
    const world = pose.world[skeleton.boneIndex(name)]!;
    const [[x, y], [toX, toY]] = [world.apply([0, 0]), world.apply([10, 0])];
    return Math.atan2(toY - y, toX - x) * (180 / Math.PI);
  };
  return Array.from({ length: CYCLE }, () => {
    const frame = {
      legs: Object.fromEntries(LEGS.map((leg) => [leg, joints(p, leg)])) as Frame['legs'],
      body: {
        hip: joint(p, 'hip').y,
        shoulder: joint(p, 'chest').y,
        pelvis: angle('hip'),
        head: angle('head'),
        tail: angle('tail_1'),
        tailTip: angle('tail_3'),
        ear: angle('ear_l'),
      },
    };
    p.update(step);
    return frame;
  });
}

/** When each foot is down: while its toes go back as fast as the body goes forward. Parts of the cycle. */
function footfalls(growth: number): Record<Leg, { down: number; duty: number; stride: number }> {
  const cycle = walkCycle(growth);
  const way = (walkSpeed(growth) * 0.8) / CYCLE;
  const measure = (leg: Leg) => {
    const x = (i: number) => cycle[i % CYCLE]!.legs[leg].at(-1)!.x;
    const planted = cycle.map((_, i) => Math.abs(x(i + 1) - x(i) + way) < 0.1 * way);
    const down = planted.findIndex((now, i) => now && !planted[(i + CYCLE - 1) % CYCLE] && planted[(i + 20) % CYCLE]);
    let length = 0;
    while (length < CYCLE && planted[(down + length) % CYCLE]) length++;
    return { down: down / CYCLE, duty: length / CYCLE, stride: x(down) - x(down + length) };
  };
  return { bl: measure('bl'), fl: measure('fl'), br: measure('br'), fr: measure('fr') };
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
      const legLength = joint(p, 'upper_fl').y - sole(p, 'fl').y;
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

  test.each([0, 0.5, 1])('walk keeps the feet near the ground at growth %d', (growth) => {
    const path = walkSoles(growth);
    for (const leg of LEGS) {
      const ys = path[leg].map((point) => point.y);
      expect(Math.min(...ys), leg).toBeGreaterThan(-1);
      expect(Math.max(...ys), leg).toBeGreaterThan(5);
      expect(Math.max(...ys), leg).toBeLessThan(60);
    }
  });

  test.each(GROWTHS)('the two legs of a pair do the same, half a cycle apart, at growth %d', (growth) => {
    const cycle = walkCycle(growth);
    for (const [near, far] of [['bl', 'br'], ['fl', 'fr']] as const) {
      cycle.forEach((frame, i) => {
        const other = cycle[(i + CYCLE / 2) % CYCLE]!;
        const [a, b] = [frame.legs[near], other.legs[far]];
        for (let j = 1; j < a.length; j++) {
          // Seen from the top of its own leg, every joint and the toes must be in the same place.
          const gap = Math.hypot(a[j]!.x - a[0]!.x - (b[j]!.x - b[0]!.x), a[j]!.y - b[j]!.y);
          expect(gap, `${near} and ${far}, joint ${j}, frame ${i}`).toBeLessThan(0.3);
        }
      });
    }
  });

  test.each(GROWTHS)('the feet land a quarter cycle apart and all stay down equally long at growth %d', (growth) => {
    const steps = footfalls(growth);
    const after = (leg: Leg) => (steps[leg].down - steps.bl.down + 1) % 1;
    expect(after('fl')).toBeCloseTo(0.25, 1.7);
    expect(after('br')).toBeCloseTo(0.5, 1.7);
    expect(after('fr')).toBeCloseTo(0.75, 1.7);
    for (const leg of LEGS) {
      expect(steps[leg].duty, leg).toBeGreaterThan(0.6);
      expect(steps[leg].duty, leg).toBeLessThan(0.75);
      expect(Math.abs(steps[leg].duty - steps.bl.duty), leg).toBeLessThan(0.01);
      // The stride on the ground is as long as the way the body goes meanwhile.
      const way = walkSpeed(growth) * steps[leg].duty * 0.8;
      expect(Math.abs(steps[leg].stride - way), `${leg} stride`).toBeLessThan(2);
    }
  });

  test.each(GROWTHS)('the body moves the same for the left and the right step at growth %d', (growth) => {
    const cycle = walkCycle(growth);
    for (const part of Object.keys(cycle[0]!.body)) {
      const curve = cycle.map(({ body }) => body[part]!);
      const uneven = Math.max(...curve.map((value, i) => Math.abs(value - curve[(i + CYCLE / 2) % CYCLE]!)));
      expect(uneven, part).toBeLessThan(0.1);
      expect(Math.max(...curve) - Math.min(...curve), `${part} moves`).toBeGreaterThan(0.5);
    }
  });

  test.each(GROWTHS)('painted paws touch the ground line while they stand, never pass it, and do not slide at growth %d', async (growth) => {
    const painted = await painter();
    const standing = load(growth);
    const solePoint = Object.fromEntries(
      LEGS.map((leg) => {
        const ys = quadOf(standing, leg).positions.map(([, y]) => y);
        return [leg, ys.indexOf(Math.min(...ys))];
      }),
    ) as Record<Leg, number>;
    const spots: Record<Leg, number[]> = { fl: [], fr: [], bl: [], br: [] };

    const p = load(growth);
    p.play('walk', true);
    p.update(0);
    // 7 ms steps fall between the keys, which are 12.5 ms apart.
    const step = 0.007;
    for (let time = 0; time < 1.6; time += step) {
      for (const leg of LEGS) {
        const quad = quadOf(p, leg);
        const lowest = Math.min(...painted(quad, 12).map(([, y]) => y));
        const phase = (time / 0.8 - LANDS[leg] + 2) % 1;
        const label = `leg_${leg} at ${time.toFixed(3)}s`;
        expect(lowest, label).toBeGreaterThan(-1.5);
        // Flat first, then rolling off the rounded toes.
        if (phase > 0.02 && phase < 0.6) expect(lowest, `${label} stands`).toBeLessThan(phase < 0.42 ? 2 : 4);
        // Flat on the ground, before the heel comes up. One step only: the next one is elsewhere.
        if (phase > 0.02 && phase < 0.42 && time >= LANDS[leg] * 0.8 && time < (LANDS[leg] + 0.5) * 0.8) {
          spots[leg].push(quad.positions[solePoint[leg]]![0] + walkSpeed(growth) * time);
        }
      }
      p.update(step);
    }
    for (const leg of LEGS) {
      expect(spots[leg].length, leg).toBeGreaterThan(40);
      expect(Math.max(...spots[leg]) - Math.min(...spots[leg]), `${leg} slides`).toBeLessThan(1.5);
    }
  });

  test('every leg bends the right way, gives under weight, folds to swing, and never snaps', () => {
    const cycle = walkCycle(1);
    for (const leg of LEGS) {
      // Positive: the joint points forward. 0 is a straight leg.
      const bends = cycle.map(({ legs }) => [1, 2].map((j) => bendAt(legs[leg], j)));
      const upper = bends.map(([value]) => value!);
      const lower = bends.map(([, value]) => value!);
      const hind = leg.startsWith('b');
      const at = (curve: number[], phase: number) => curve[Math.round((LANDS[leg] + phase) * CYCLE) % CYCLE]!;
      const range = (curve: number[], from: number, to: number) => {
        const part = Array.from({ length: 20 }, (_, i) => at(curve, from + ((to - from) * i) / 19));
        return Math.max(...part) - Math.min(...part);
      };
      // Hind: knee forward, hock back. Front: elbow back, wrist forward when the paw hangs.
      if (hind) {
        expect(Math.min(...upper), `${leg} knee`).toBeGreaterThan(20);
        expect(Math.max(...lower), `${leg} hock`).toBeLessThan(0);
        expect(at(upper, 0.75) - at(upper, 0.5), `${leg} knee folds`).toBeGreaterThan(20);
      } else {
        expect(Math.max(...upper), `${leg} elbow`).toBeLessThan(-10);
        expect(Math.max(...lower), `${leg} wrist folds`).toBeGreaterThan(40);
      }
      expect(range(upper, 0.02, 0.6), `${leg} is a stiff post`).toBeGreaterThan(8);
      for (const curve of [upper, lower]) {
        curve.forEach((value, i) => {
          const [before, next] = [curve[(i + CYCLE - 1) % CYCLE]!, curve[(i + 1) % CYCLE]!];
          expect(Math.abs(next - 2 * value + before), `${leg} snaps at ${i}`).toBeLessThan(2.5);
        });
      }
    }
  });

  test.each(GROWTHS)('no joint bends further or the other way than a dog can at growth %d', (growth) => {
    // Degrees from straight, positive with the joint pointing forward.
    const limits = { elbow: [-90, -15], wrist: [-3, 65], knee: [45, 110], hock: [-75, -5] } as const;
    const cycle = walkCycle(growth);
    for (const leg of LEGS) {
      const names = leg.startsWith('b') ? (['knee', 'hock'] as const) : (['elbow', 'wrist'] as const);
      cycle.forEach(({ legs }, i) => {
        const phase = (i / CYCLE - LANDS[leg] + 1) % 1;
        names.forEach((name, j) => {
          const bend = bendAt(legs[leg], j + 1);
          const label = `${leg} ${name} at ${phase.toFixed(2)} of its step`;
          expect(bend, label).toBeGreaterThan(limits[name][0]);
          expect(bend, label).toBeLessThan(limits[name][1]);
          // The wrist carries the dog straight and folds only in the air.
          if (name === 'wrist' && phase < 0.6) expect(bend, label).toBeLessThan(5);
        });
      });
    }
  });

  test.each(GROWTHS)('a bent leg stays as thick as it is painted at growth %d', async (growth) => {
    const painted = await painter();
    const widths = (p: PetPlayer, leg: Leg) => {
      const [fur, points] = [painted(quadOf(p, leg)), joints(p, leg)];
      return [1, 2].map((i) => widthAt(fur, points, i));
    };
    const standing = load(growth);
    const rest = Object.fromEntries(LEGS.map((leg) => [leg, widths(standing, leg)])) as Record<Leg, number[]>;
    const p = load(growth);
    p.play('walk', true);
    p.update(0);
    for (let i = 0; i < 40; i++) {
      for (const leg of LEGS) {
        widths(p, leg).forEach((width, j) => {
          expect(rest[leg][j], leg).toBeGreaterThan(40);
          expect(width / rest[leg][j]!, `${JOINTS[leg][j + 1]} at ${(i * 0.02).toFixed(2)}s`).toBeGreaterThan(0.8);
        });
      }
      p.update(0.02);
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

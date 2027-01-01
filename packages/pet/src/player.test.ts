import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { PetLoadError, PetPlayer, type PetAssets } from './index.js';

const fixture = (name: string) => readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url), 'utf8');
const tiny: PetAssets = { skeleton: fixture('tiny.json'), atlas: fixture('tiny.atlas') };

const load = (growth = 0) => PetPlayer.load(tiny, { skin: 'dog-03', growth });

/** World transform of the `head` bone: [a c tx; b d ty]. */
function head(p: PetPlayer): { a: number; b: number } {
  const skeleton = p.skeleton as { boneIndex(name: string): number };
  const pose = p.pose as { world: { a: number; b: number }[] };
  return pose.world[skeleton.boneIndex('head')]!;
}
const headRotation = (p: PetPlayer) => (Math.atan2(head(p).b, head(p).a) * 180) / Math.PI;
const headScale = (p: PetPlayer) => Math.hypot(head(p).a, head(p).b);

function loadError(assets: PetAssets, skin = 'dog-03'): PetLoadError {
  try {
    PetPlayer.load(assets, { skin, growth: 0 });
  } catch (error) {
    expect(error).toBeInstanceOf(PetLoadError);
    return error as PetLoadError;
  }
  throw new Error('load did not throw');
}

describe('PetPlayer', () => {
  test('loads and advances an animation', () => {
    const p = load();
    expect(p.animations).toEqual(expect.arrayContaining(['walk', 'age']));
    expect(p.skins).toEqual(['dog-03']);
    p.play('walk', true);
    p.update(0.05);
    p.update(0.05);
    expect(headRotation(p)).toBeCloseTo(6);
  });

  test('a looping animation wraps around', () => {
    const p = load();
    p.play('walk', true);
    for (let i = 0; i < 11; i++) p.update(0.1);
    expect(headRotation(p)).toBeCloseTo(6);
  });

  test('play crossfades from the previous animation', () => {
    const p = load();
    p.play('walk', true);
    for (let i = 0; i < 5; i++) p.update(0.1); // head at 30 degrees
    p.play('walk', true, 0.2); // restart at 0 degrees, fading from the running one
    p.update(0.1);
    // Halfway between the old entry (0.6 s: 24 degrees) and the new one (0.1 s: 6 degrees).
    expect(headRotation(p)).toBeCloseTo(15);
  });

  test('growth poses the age animation and sets scale', () => {
    const p = load(0);
    expect(p.scale).toBeCloseTo(0.6);
    expect(headScale(p)).toBeCloseTo(1.6);
    p.setGrowth(0.5);
    p.update(0);
    expect(headScale(p)).toBeCloseTo(1.3);
    p.setGrowth(1);
    p.update(0);
    expect(p.scale).toBeCloseTo(1.0);
    expect(headScale(p)).toBeCloseTo(1.0);
  });

  test('age stays put while another animation runs', () => {
    const p = load(0.5);
    p.play('walk', true);
    p.update(0.1);
    p.update(0.1);
    expect(headScale(p)).toBeCloseTo(1.3);
    expect(headRotation(p)).toBeCloseTo(12);
  });

  test('growth is clamped', () => {
    const p = load(0.5);
    p.setGrowth(-1);
    p.update(0);
    expect(p.scale).toBeCloseTo(0.6);
    expect(headScale(p)).toBeCloseTo(1.6);
    p.setGrowth(7);
    p.update(0);
    expect(p.scale).toBeCloseTo(1.0);
    expect(headScale(p)).toBeCloseTo(1.0);
    expect(load(7).scale).toBeCloseTo(1.0);
  });

  test('a long frame advances at most 0.1 s', () => {
    const p = load();
    p.play('walk', true);
    p.update(5);
    expect(headRotation(p)).toBeCloseTo(6);
  });

  test('quads shows the attachments of the chosen skin', () => {
    const quads = load().quads();
    expect(quads).toHaveLength(1);
    expect(quads[0]).toMatchObject({ kind: 'region', image: 'head', blend: 'normal', color: [1, 1, 1, 1] });
    expect(quads[0]!.positions).toHaveLength(4);
  });

  test('unknown animation throws', () => {
    expect(() => load().play('fly', true)).toThrow(/fly/);
  });

  test('unknown skin throws PetLoadError with part "skin"', () => {
    const error = loadError(tiny, 'cat-01');
    expect(error.part).toBe('skin');
    expect(error.message).toMatch(/cat-01/);
  });

  test('broken skeleton throws PetLoadError with part "skeleton"', () => {
    expect(loadError({ ...tiny, skeleton: '{' }).part).toBe('skeleton');
    expect(loadError({ ...tiny, skeleton: '{"bones": []}' }).part).toBe('skeleton');
    expect(loadError({ ...tiny, skeleton: new Uint8Array([1, 2, 3]) }).part).toBe('skeleton');
  });

  test('a skeleton without an age animation throws PetLoadError with part "skeleton"', () => {
    const json = JSON.parse(fixture('tiny.json'));
    delete json.animations.age;
    const error = loadError({ ...tiny, skeleton: JSON.stringify(json) });
    expect(error.part).toBe('skeleton');
    expect(error.message).toMatch(/age/);
  });

  test('broken atlas throws PetLoadError with part "atlas"', () => {
    expect(loadError({ ...tiny, atlas: '' }).part).toBe('atlas');
    expect(loadError({ ...tiny, atlas: '<!doctype html>' }).part).toBe('atlas');
  });
});

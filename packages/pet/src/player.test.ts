import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { PetLoadError, PetPlayer, type PetAssets } from './index.js';

const fixture = (name: string) => readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url), 'utf8');
const tiny: PetAssets = { skeleton: fixture('tiny.json'), atlas: fixture('tiny.atlas') };

const load = (growth = 0, assets = tiny) => PetPlayer.load(assets, { skin: 'dog-03', growth });

const atlasOf = (...regions: string[]) =>
  `tiny.png\nsize: 64, 64\n${regions.map((name) => `${name}\nbounds: 0, 0, 10, 8\n`).join('')}`;

/** The tiny skeleton, changed by `edit`. */
function tinyWith(edit: (json: any) => void): string {
  const json = JSON.parse(fixture('tiny.json'));
  edit(json);
  return JSON.stringify(json);
}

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

  test('a multi-line error page is not an atlas', () => {
    const page = '<!doctype html>\n<html>\n<body>\nNot Found\n</body>\n</html>\n';
    expect(loadError({ ...tiny, atlas: page }).part).toBe('atlas');
  });

  test('an atlas without an image the skin needs throws, naming it', () => {
    const error = loadError({ ...tiny, atlas: atlasOf('zzz') });
    expect(error.part).toBe('atlas');
    expect(error.message).toMatch(/"head"/);
  });

  test('attachments hidden in the setup pose need their images too', () => {
    const skeleton = tinyWith((json) => {
      json.skins[0].attachments.head['head-blink'] = { width: 10, height: 8 };
    });
    expect(loadError({ skeleton, atlas: tiny.atlas }).message).toMatch(/"head-blink"/);
    expect(() => load(0, { skeleton, atlas: atlasOf('head', 'head-blink') })).not.toThrow();
  });

  test('needs the images of the default skin, meshes, linked meshes and sequence frames', () => {
    const mesh = { type: 'mesh', uvs: [0, 0, 1, 0, 1, 1], triangles: [0, 1, 2], vertices: [0, 0, 1, 0, 1, 1] };
    const skeleton = tinyWith((json) => {
      json.skins[0].attachments.head.fur = { ...mesh, path: 'dog-03/fur' };
      json.skins.push({
        name: 'default',
        attachments: {
          head: {
            ear: { type: 'linkedmesh', parent: 'fur', skin: 'dog-03' },
            tail: { width: 4, height: 4, sequence: { count: 2, start: 1, digits: 2 } },
          },
        },
      });
    });
    const all = ['head', 'dog-03/fur', 'ear', 'tail01', 'tail02'];
    expect(() => load(0, { skeleton, atlas: atlasOf(...all) })).not.toThrow();
    for (const missing of all) {
      const atlas = atlasOf(...all.filter((name) => name !== missing));
      expect(loadError({ skeleton, atlas }).message).toContain(`"${missing}"`);
    }
  });

  test('does not need images of other skins, replaced attachments or shapes without a picture', () => {
    const skeleton = tinyWith((json) => {
      json.skins.push(
        { name: 'dog-04', attachments: { head: { head: { path: 'dog-04/head', width: 10, height: 8 } } } },
        {
          name: 'default',
          attachments: {
            head: {
              head: { path: 'replaced', width: 10, height: 8 },
              hit: { type: 'boundingbox', vertexCount: 3, vertices: [0, 0, 1, 0, 1, 1] },
              nose: { type: 'point' },
            },
          },
        },
      );
    });
    expect(() => load(0, { skeleton, atlas: tiny.atlas })).not.toThrow();
  });

  test('an indexed atlas region is found by name and index', () => {
    const skeleton = tinyWith((json) => {
      json.skins[0].attachments.head.head.path = 'head2';
    });
    expect(() => load(0, { skeleton, atlas: `${tiny.atlas}index: 2\n` })).not.toThrow();
  });
});

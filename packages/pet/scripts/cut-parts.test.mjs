import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { cutParts } from './cut-parts.mjs';

const art = new URL('../../../art/pet/dog-03/', import.meta.url);
const NAMES = [
  'head', 'muzzle', 'eye_open', 'eye_closed', 'ear_l', 'ear_r', 'body', 'tail',
  'leg_fl', 'leg_fr', 'leg_bl', 'leg_br',
];

const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const solid = (width, height, background) =>
  sharp({ create: { width, height, channels: 4, background } }).png().toBuffer();
const pixels = async (png) => {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { ...info, at: (x, y) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)] };
};

describe('cutParts', () => {
  it('cuts each part into a canvas-sized layer, transparent outside its polygon', async () => {
    const source = await solid(60, 40, '#ff0000');
    const layers = await cutParts(source, {
      canvas: [60, 40],
      parts: { body: { polygon: square(10, 10, 30, 30), z: 0 } },
    });
    const body = await pixels(layers.get('body'));
    expect([body.width, body.height]).toEqual([60, 40]);
    expect(body.at(20, 20)).toEqual([255, 0, 0, 255]);
    expect(body.at(45, 20)[3]).toBe(0);
    expect(body.at(20, 36)[3]).toBe(0);
  });

  it('feathers the polygon edge over about 6px', async () => {
    const source = await solid(60, 40, '#ff0000');
    const layers = await cutParts(source, {
      canvas: [60, 40],
      parts: { body: { polygon: square(10, 10, 30, 30), z: 0 } },
    });
    const body = await pixels(layers.get('body'));
    expect(body.at(30, 20)[3]).toBeGreaterThan(40);
    expect(body.at(30, 20)[3]).toBeLessThan(215);
    expect(body.at(25, 20)[3]).toBe(255);
    expect(body.at(35, 20)[3]).toBe(0);
  });

  it('makes a far leg as a darker copy of the near one, moved sideways', async () => {
    const source = await solid(60, 40, '#c86432');
    const layers = await cutParts(source, {
      canvas: [60, 40],
      parts: {
        near: { polygon: square(5, 5, 25, 35), z: 1 },
        far: { copyOf: 'near', shift: 30, shade: [0.5, 0.8, 1], z: 0 },
      },
    });
    const far = await pixels(layers.get('far'));
    expect(far.at(45, 20)).toEqual([100, 80, 50, 255]);
    expect(far.at(15, 20)[3]).toBe(0);
  });

  it('leaves a hidden part empty', async () => {
    const source = await solid(60, 40, '#ff0000');
    const layers = await cutParts(source, {
      canvas: [60, 40],
      parts: { ear_r: { polygon: square(10, 10, 30, 30), z: 0, hidden: true } },
    });
    const ear = await pixels(layers.get('ear_r'));
    expect(ear.at(20, 20)[3]).toBe(0);
  });

  it('draws the closed eye as a dark line over fur copied from beside the eye', async () => {
    const fur = await solid(60, 60, '#e0c090');
    const eye = await solid(12, 12, '#201008');
    const source = await sharp(fur).composite([{ input: eye, left: 24, top: 34 }]).png().toBuffer();
    const layers = await cutParts(source, {
      canvas: [60, 60],
      parts: { eye_closed: { polygon: square(20, 30, 40, 50), z: 0, patchFrom: [0, -24] } },
    });
    const closed = await pixels(layers.get('eye_closed'));
    expect(closed.at(30, 35)).toEqual([224, 192, 144, 255]);
    expect(closed.at(30, 42)[0]).toBeLessThan(80);
    expect(closed.at(5, 5)[3]).toBe(0);
  });

  it.each([[[-1, 10]], [[61, 10]], [[10, 41]]])('rejects a polygon point %j outside the canvas', async (point) => {
    const source = await solid(60, 40, '#ff0000');
    const parts = { canvas: [60, 40], parts: { body: { polygon: [point, [20, 20], [10, 20]], z: 0 } } };
    await expect(cutParts(source, parts)).rejects.toThrow(/body.*outside the canvas/);
  });

  it('rejects a source whose size is not the canvas', async () => {
    const source = await solid(60, 40, '#ff0000');
    await expect(cutParts(source, { canvas: [80, 40], parts: {} })).rejects.toThrow(/60x40/);
  });
});

describe('dog-03', () => {
  const load = async () => ({
    source: await readFile(new URL('source.png', art)),
    parts: JSON.parse(await readFile(new URL('parts.json', art), 'utf8')),
  });

  it('has all 12 layers, and stacked in z order they leave no hole in the near side of the dog', async () => {
    const { source, parts } = await load();
    const layers = await cutParts(source, parts);
    expect([...layers.keys()].sort()).toEqual([...NAMES].sort());

    const stack = NAMES.filter((name) => name !== 'eye_closed')
      .sort((a, b) => parts.parts[a].z - parts.parts[b].z)
      .map((name) => ({ input: layers.get(name) }));
    const [width, height] = parts.canvas;
    const stacked = await sharp(await solid(width, height, '#00000000')).composite(stack).png().toBuffer();

    const want = await sharp(source).ensureAlpha().raw().toBuffer();
    const got = await sharp(stacked).ensureAlpha().raw().toBuffer();
    // The painted far legs are not used: copies of the near legs stand there, in another place.
    const farLeg = (x, y) => y > 395 && ((x > 312 && x < 440) || (x > 670 && x < 800));
    let holes = 0;
    for (let i = 3; i < want.length; i += 4) {
      const pixel = (i - 3) / 4;
      if (want[i] - got[i] > 24 && !farLeg(pixel % width, Math.floor(pixel / width))) holes++;
    }
    expect(holes).toBe(0);
  });

  it('cuts the same bytes every time', async () => {
    const { source, parts } = await load();
    const [first, second] = [await cutParts(source, parts), await cutParts(source, parts)];
    for (const [name, png] of first) expect(png.equals(second.get(name)), name).toBe(true);
  });
});

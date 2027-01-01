// Makes the sprites the puppy turns around with, from art/pet/dog-03/turn, sized and anchored to match the
// side-view rig. Needs `pnpm build` first. Run again when the rig's standing pose changes.
// Run: node packages/pet/scripts/build-turn.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { PetPlayer, parseAtlas } from '../dist/index.js';

const SKIN = 'dog-03';
const VIEWS = ['quarter', 'front'];
const GROWTHS = [0, 0.25, 0.5, 0.75, 1];
// Screen px per skeleton unit of the grown dog in the PC window (`baseZoom(170)`), on a 2x screen.
const PIXELS_PER_UNIT = ((170 / 2 - 3) / 457) * 2;
// Transparent rim, so the edge of a sprite is not smeared when it is filtered.
const PAD = 2;

// Plain paths: the PC tests load this file, and Vite rewrites `new URL(..., import.meta.url)`.
const here = dirname(fileURLToPath(import.meta.url));
const art = join(here, '../../../art/pet/dog-03/turn');
const assets = join(here, '../assets');
const out = join(assets, 'turn');

/**
 * What of a picture is painted: its bounds (right and bottom are exclusive) and the x of its centre of mass.
 * `alpha` is one byte per pixel.
 */
export function painted(alpha, width, height) {
  let left = width, top = height, right = 0, bottom = 0, sum = 0, mass = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = alpha[y * width + x];
      sum += a * (x + 0.5);
      mass += a;
      if (a <= 128) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  }
  return { left, top, right, bottom, centre: sum / mass };
}

/** The alpha of the rig standing still, one px per skeleton unit, with the root bone at (`x`, `y`). */
async function standing(growth) {
  const skeleton = await readFile(join(assets, 'puppy.json'), 'utf8');
  const atlas = await readFile(join(assets, 'puppy.atlas'), 'utf8');
  const [page] = parseAtlas(atlas).pages;
  const regions = new Map(page.regions.map((region) => [region.name, region]));
  const texture = await sharp(join(assets, page.name)).ensureAlpha().raw().toBuffer();
  const player = PetPlayer.load({ skeleton, atlas }, { skin: SKIN, growth });
  player.play('idle', true);
  player.update(0);

  const [width, height, x0, y0] = [1200, 900, 600, 800];
  const alpha = new Uint8Array(width * height);
  for (const quad of player.quads()) {
    const region = regions.get(quad.image);
    const corners = quad.positions.map(([x, y], i) => ({
      x: x0 + x,
      y: y0 - y,
      u: region.x + quad.uvs[i][0] * region.width,
      v: region.y + quad.uvs[i][1] * region.height,
    }));
    const triangles = quad.kind === 'mesh' ? quad.triangles : [0, 1, 2, 0, 2, 3];
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = [corners[triangles[t]], corners[triangles[t + 1]], corners[triangles[t + 2]]];
      const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
      if (!area) continue;
      for (let y = Math.floor(Math.min(a.y, b.y, c.y)); y <= Math.max(a.y, b.y, c.y); y++) {
        for (let x = Math.floor(Math.min(a.x, b.x, c.x)); x <= Math.max(a.x, b.x, c.x); x++) {
          const [px, py] = [x + 0.5, y + 0.5];
          const wb = ((px - a.x) * (c.y - a.y) - (c.x - a.x) * (py - a.y)) / area;
          const wc = ((b.x - a.x) * (py - a.y) - (px - a.x) * (b.y - a.y)) / area;
          const wa = 1 - wb - wc;
          if (Math.min(wa, wb, wc) < 0) continue;
          const u = Math.floor(wa * a.u + wb * b.u + wc * c.u);
          const v = Math.floor(wa * a.v + wb * b.v + wc * c.v);
          const i = y * width + x;
          alpha[i] = Math.max(alpha[i], texture[(v * page.width + u) * 4 + 3]);
        }
      }
    }
  }
  return { alpha, width, height, x: x0, y: y0 };
}

/** Where the standing rig touches the ground, in skeleton units from the root bone (y up), and how tall it is. */
export async function rigRest(growth) {
  const { alpha, width, height, x, y } = await standing(growth);
  const box = painted(alpha, width, height);
  return { growth, anchor: box.centre - x, ground: y - box.bottom, height: box.bottom - box.top };
}

const alphaOf = (image) => sharp(image).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });

async function build() {
  await mkdir(out, { recursive: true });
  const round = (value) => Math.round(value * 1000) / 1000;
  const rig = [];
  for (const growth of GROWTHS) rig.push(await rigRest(growth));
  const adult = rig.at(-1);

  const views = {};
  for (const name of VIEWS) {
    const source = join(art, `${name}.png`);
    const { data, info } = await alphaOf(source);
    const box = painted(data, info.width, info.height);
    // The picture is as tall, from the ground to the top of the head, as the standing adult rig.
    const tall = Math.round(adult.height * PIXELS_PER_UNIT);
    const wide = Math.round(((box.right - box.left) * tall) / (box.bottom - box.top));
    const sprite = await sharp(source)
      .extract({ left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top })
      .resize(wide, tall, { fit: 'fill' })
      .extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    await writeFile(join(out, `${name}.png`), sprite);
    const small = await alphaOf(sprite);
    const { width, height } = small.info;
    views[name] = {
      width,
      height,
      ground: height - PAD,
      anchor: round(painted(small.data, width, height).centre),
      unitsPerPixel: round(adult.height / tall),
    };
  }

  const rest = rig.map(({ growth, anchor, ground }) => ({ growth, anchor: round(anchor), ground }));
  await writeFile(join(out, 'turn.json'), `${JSON.stringify({ views, rig: rest }, null, 2)}\n`);
  console.log(views, rig);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await build();

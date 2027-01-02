// Draws the exported puppy in software, to judge its motion without a browser. Needs `pnpm build` first.
// One frame:  node packages/pet/scripts/render-preview.mjs <animation> <growth> <seconds> <out.png>
// The looping walks, with the ground passing by (needs ffmpeg):  node packages/pet/scripts/render-preview.mjs gif
// The contact sheets in docs/superpowers/notes/puppy-phase0:  node packages/pet/scripts/render-preview.mjs
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { PetPlayer, parseAtlas } from '../dist/index.js';

const SKIN = 'dog-03';
const BACKGROUND = [0xac, 0xb2, 0x76];
const GROUND_LINE = [0x8c, 0x92, 0x5a];
const STEP = 1 / 60;
// One picture, in skeleton units around the root bone (which is on the ground).
const VIEW = { left: -470, right: 470, top: 700, bottom: -60 };

const assets = new URL('../assets/', import.meta.url);
const sheets = new URL('../../../docs/superpowers/notes/puppy-phase0/', import.meta.url);

const skeleton = await readFile(new URL('puppy.json', assets), 'utf8');
const atlas = await readFile(new URL('puppy.atlas', assets), 'utf8');
const [page] = parseAtlas(atlas).pages;
const regions = new Map(page.regions.map((region) => [region.name, region]));
const texture = await sharp(await readFile(new URL(page.name, assets))).ensureAlpha().raw().toBuffer();

/** A player that has run `animation` for `seconds`, frame by frame so that physics takes part. */
function playTo(animation, growth, seconds) {
  const player = PetPlayer.load({ skeleton, atlas }, { skin: SKIN, growth });
  player.play(animation, true);
  const frames = Math.round(seconds / STEP);
  for (let i = 0; i < frames; i++) player.update(STEP);
  return player;
}

/** Bilinear texture sample as [r, g, b, a], colours multiplied by alpha, each 0..255. */
function sampleTexture(x, y) {
  const left = Math.floor(x - 0.5);
  const top = Math.floor(y - 0.5);
  const sum = [0, 0, 0, 0];
  for (const [px, py] of [[left, top], [left + 1, top], [left, top + 1], [left + 1, top + 1]]) {
    if (px < 0 || py < 0 || px >= page.width || py >= page.height) continue;
    const share = (1 - Math.abs(x - 0.5 - px)) * (1 - Math.abs(y - 0.5 - py));
    const i = (py * page.width + px) * 4;
    const alpha = (texture[i + 3] / 255) * share;
    for (let c = 0; c < 3; c++) sum[c] += texture[i + c] * alpha;
    sum[3] += 255 * alpha;
  }
  return sum;
}

function drawQuad(canvas, quad, scale) {
  const region = regions.get(quad.image);
  const corners = quad.positions.map(([x, y], i) => ({
    x: (x * scale - VIEW.left) * canvas.zoom,
    y: (VIEW.top - y * scale) * canvas.zoom,
    u: region.x + quad.uvs[i][0] * region.width,
    v: region.y + quad.uvs[i][1] * region.height,
  }));
  const triangles = quad.kind === 'mesh' ? quad.triangles : [0, 1, 2, 0, 2, 3];
  // Pixels on an edge that two triangles share are drawn once. Where a bent mesh overlaps itself, both are drawn.
  const drawn = new Set();
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [corners[triangles[t]], corners[triangles[t + 1]], corners[triangles[t + 2]]];
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (!area) continue;
    const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
    const maxX = Math.min(canvas.width - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
    const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
    const maxY = Math.min(canvas.height - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const wb = ((px - a.x) * (c.y - a.y) - (c.x - a.x) * (py - a.y)) / area;
        const wc = ((b.x - a.x) * (py - a.y) - (px - a.x) * (b.y - a.y)) / area;
        const wa = 1 - wb - wc;
        const index = y * canvas.width + x;
        const inside = Math.min(wa, wb, wc);
        if (inside < -1e-9) continue;
        if (inside < 1e-9) {
          if (drawn.has(index)) continue;
          drawn.add(index);
        }
        const colour = sampleTexture(wa * a.u + wb * b.u + wc * c.u, wa * a.v + wb * b.v + wc * c.v);
        const behind = 1 - colour[3] / 255;
        for (let k = 0; k < 3; k++) canvas.data[index * 3 + k] = colour[k] + canvas.data[index * 3 + k] * behind;
      }
    }
  }
}

/** The ground speed the flat puppy's walk was drawn for, in skeleton units per second (the apps show the 3D model now). */
const walkSpeed = (growth) => 220 + 140 * growth;
const WALK_SECONDS = 0.8;
/** Marks on the ground per walk cycle: a whole number, so that the loop closes. */
const TICKS = 6;

/**
 * The posed puppy at its drawing size, with a line where the ground is. With `walked`, the seconds it has
 * walked, the ground has marks that pass by at walking speed: a planted paw keeps its place between them.
 */
function drawFrame(player, zoom, walked, growth) {
  const width = Math.round((VIEW.right - VIEW.left) * zoom);
  const height = Math.round((VIEW.top - VIEW.bottom) * zoom);
  const canvas = { width, height, zoom, data: new Uint8ClampedArray(width * height * 3) };
  const ground = Math.round(VIEW.top * zoom);
  for (let i = 0; i < canvas.data.length; i++) {
    const onGround = Math.floor(i / 3 / width) === ground;
    canvas.data[i] = (onGround ? GROUND_LINE : BACKGROUND)[i % 3];
  }
  if (walked !== undefined) {
    const speed = walkSpeed(growth) * player.scale * zoom;
    const gap = (speed * WALK_SECONDS) / TICKS;
    const first = (((-VIEW.left * zoom - speed * walked) % gap) + gap) % gap;
    for (let x = first; x < width; x += gap) {
      for (let y = ground; y < ground + 16 * zoom; y++) {
        for (let dx = 0; dx < Math.max(1, 3 * zoom); dx++) {
          const column = Math.round(x) + dx;
          if (column >= 0 && column < width) canvas.data.set(GROUND_LINE, (y * width + column) * 3);
        }
      }
    }
  }
  for (const quad of player.quads()) drawQuad(canvas, quad, player.scale);
  return sharp(Buffer.from(canvas.data), { raw: { width, height, channels: 3 } }).png().toBuffer();
}

async function writeSheet(file, players, columns, zoom) {
  const frames = await Promise.all(players.map((player) => drawFrame(player, zoom)));
  const { width, height } = await sharp(frames[0]).metadata();
  const rows = Math.ceil(frames.length / columns);
  await sharp({ create: { width: width * columns, height: height * rows, channels: 3, background: '#ACB276' } })
    .composite(frames.map((input, i) => ({ input, left: (i % columns) * width, top: Math.floor(i / columns) * height })))
    .png({ palette: true })
    .toFile(fileURLToPath(new URL(file, sheets)));
}

/** One walk cycle at 50 frames a second, the fastest a GIF can hold exactly: 40 frames of 0.02 s. */
async function writeWalk(file, growth) {
  const rate = 50;
  const player = playTo('walk', growth, 2 * WALK_SECONDS);
  const directory = await mkdtemp(join(tmpdir(), 'puppy-walk-'));
  try {
    for (let i = 0; i < WALK_SECONDS * rate; i++) {
      const frame = await drawFrame(player, 0.5, i / rate, growth);
      await sharp(frame).toFile(join(directory, `f${String(i).padStart(2, '0')}.png`));
      player.update(1 / rate);
    }
    const filter = 'split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none';
    const input = ['-framerate', String(rate), '-i', join(directory, 'f%02d.png')];
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...input, '-vf', filter, '-loop', '0', fileURLToPath(new URL(file, sheets))]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const [animation, growth, seconds, out] = process.argv.slice(2);
if (animation === 'gif') {
  await writeWalk('walk-adult.gif', 1);
  await writeWalk('walk-newborn.gif', 0);
} else if (animation) {
  if (!out) throw new Error('usage: render-preview.mjs <animation> <growth> <seconds> <out.png>');
  await sharp(await drawFrame(playTo(animation, Number(growth), Number(seconds)), 1)).toFile(out);
} else {
  await mkdir(sheets, { recursive: true });
  // The second cycle, when the tail and ear have settled into the rhythm.
  const walk = Array.from({ length: 8 }, (_, i) => playTo('walk', 1, 0.8 + i * 0.1));
  await writeSheet('walk-sheet.png', walk, 4, 0.5);
  await writeSheet('idle-sheet.png', [0, 0.5, 1, 1.65].map((time) => playTo('idle', 1, time)), 2, 0.75);
  await writeSheet('growth-sheet.png', [0, 0.25, 0.5, 0.75, 1].map((value) => playTo('idle', value, 0)), 3, 0.6);
}

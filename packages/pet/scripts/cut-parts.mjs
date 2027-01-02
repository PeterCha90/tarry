// Cuts the flat side-view puppy picture into canvas-sized rig layers.
// Run: node packages/pet/scripts/cut-parts.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

// Gaussian sigma that spreads a polygon edge over about 6px.
const FEATHER_SIGMA = 1.5;

export async function cutParts(sourceBuffer, { canvas: [width, height], parts }) {
  const { data: source, info } = await sharp(sourceBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== width || info.height !== height) {
    throw new Error(`source is ${info.width}x${info.height}, canvas is ${width}x${height}`);
  }

  const layers = new Map();
  for (const [name, own] of Object.entries(parts)) {
    const part = own.copyOf ? parts[own.copyOf] : own;
    if (part.polygon.some(([x, y]) => x < 0 || y < 0 || x > width || y > height)) {
      throw new Error(`${name}: polygon point outside the canvas`);
    }
    let pixels = Buffer.alloc(source.length);
    if (!part.hidden) {
      const mask = await polygonMask(width, height, part.polygon);
      // The closed eye has no source art: fur from beside the eye covers it, then a line is drawn.
      pixels = applyMask(source, mask, width, part.patchFrom);
      if (name === 'eye_closed') pixels = await drawClosedEye(pixels, source, width, height, part.polygon);
    }
    if (own.copyOf) pixels = copyPart(pixels, width, own);
    layers.set(name, await toPng(pixels, width, height));
  }
  return layers;
}

const raw = (width, height, channels = 4) => ({ raw: { width, height, channels } });

const toPng = (pixels, width, height) => sharp(pixels, raw(width, height)).png().toBuffer();

const svg = (width, height, body) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`);

function polygonMask(width, height, polygon) {
  const shape = `<rect width="100%" height="100%" fill="#000"/><polygon points="${polygon.join(' ')}" fill="#fff"/>`;
  return sharp(svg(width, height, shape)).blur(FEATHER_SIGMA).extractChannel(0).raw().toBuffer();
}

/** `leg_br` and its like: another part again, `shift` px to the right and darker, for the far side. */
function copyPart(pixels, width, { shift, shade }) {
  const out = Buffer.alloc(pixels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    if (((i / 4) % width) + shift >= width) throw new Error('a copied part leaves the canvas');
    for (let c = 0; c < 3; c++) out[i + shift * 4 + c] = Math.round(pixels[i + c] * shade[c]);
    out[i + shift * 4 + 3] = pixels[i + 3];
  }
  return out;
}

function applyMask(source, mask, width, [dx, dy] = [0, 0]) {
  const out = Buffer.alloc(source.length);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const from = (i + dy * width + dx) * 4;
    const alpha = Math.round(((source[from + 3] ?? 0) * mask[i]) / 255);
    if (!alpha) continue;
    source.copy(out, i * 4, from, from + 3);
    out[i * 4 + 3] = alpha;
  }
  return out;
}

async function drawClosedEye(patch, source, width, height, polygon) {
  const cx = polygon.reduce((sum, [x]) => sum + x, 0) / polygon.length;
  const cy = polygon.reduce((sum, [, y]) => sum + y, 0) / polygon.length;
  const [r, g, b] = darkColourNear(source, width, Math.round(cx), Math.round(cy));
  const line = `<path d="M${cx - 7} ${cy - 1} Q${cx} ${cy + 5} ${cx + 7} ${cy - 1}" fill="none" stroke="rgb(${r},${g},${b})" stroke-width="3" stroke-linecap="round"/>`;
  return sharp(patch, raw(width, height))
    .composite([{ input: svg(width, height, line) }])
    .raw()
    .toBuffer();
}

// The eye has a bright glint, so take a dark (lower quartile) pixel from around its centre.
function darkColourNear(source, width, cx, cy) {
  const colours = [];
  for (let y = cy - 4; y <= cy + 4; y++) {
    for (let x = cx - 4; x <= cx + 4; x++) {
      const i = (y * width + x) * 4;
      colours.push([...source.subarray(i, i + 3)]);
    }
  }
  colours.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  return colours[Math.floor(colours.length / 4)];
}

const PREVIEW_BACKGROUND = '#ACB276';
const EXPLODE_MARGIN = 150;
// Where each part moves to in the exploded view, so cut shapes and overlaps can be judged.
const EXPLODE = {
  tail: [-70, -30],
  head: [60, -50], muzzle: [140, -40], eye_open: [110, -130], eye_closed: [150, -130], ear_l: [-40, -110], ear_r: [-150, -120],
  leg_bl: [-110, 100], leg_br: [0, 120], leg_fl: [-45, 110], leg_fr: [85, 100],
};

async function writePreviews(directory, layers, { canvas: [width, height], parts }) {
  const ordered = [...layers.keys()].sort((a, b) => parts[a].z - parts[b].z);
  const stack = async (names, size, offset, file) => {
    const inputs = names.map((name) => {
      const [left, top] = offset(name);
      return { input: layers.get(name), left, top };
    });
    const png = await sharp({ create: { ...size, channels: 4, background: PREVIEW_BACKGROUND } })
      .composite(inputs)
      .png()
      .toBuffer();
    await writeFile(new URL(file, directory), png);
  };

  // At rest the eyes are open; eye_closed is the swap-in for a blink.
  await stack(ordered.filter((name) => name !== 'eye_closed'), { width, height }, () => [0, 0], 'layers-preview.png');
  await stack(
    ordered,
    { width: width + 2 * EXPLODE_MARGIN, height: height + 2 * EXPLODE_MARGIN },
    (name) => (EXPLODE[name] ?? [0, 0]).map((shift) => shift + EXPLODE_MARGIN),
    'layers-exploded.png',
  );
}

async function main() {
  const art = new URL('../../../art/pet/dog-03/', import.meta.url);
  const parts = JSON.parse(await readFile(new URL('parts.json', art), 'utf8'));
  const layers = await cutParts(await readFile(new URL('source.png', art)), parts);
  await mkdir(new URL('layers/', art), { recursive: true });
  for (const [name, png] of layers) await writeFile(new URL(`layers/${name}.png`, art), png);
  await writePreviews(art, layers, parts);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();

// Builds the puppy's skeleton and animations from art/pet/rig.json and art/pet/animations.json.
// Run: node packages/pet/scripts/build-rig.mjs (after cut-parts.mjs)
//
// Rigby2D's command line does the rigging. It cannot import loose PNG layers or add slots, so the
// bones, slots and plain pictures are written as a seed skeleton file that it converts to a work file.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const art = join(root, 'art/pet');
const assets = fileURLToPath(new URL('../assets', import.meta.url));
const workFile = join(art, 'puppy.rigby');
const rigby2d = join(root, '.cache/rigby2d');

// Work files are ZIPs, which store when they were written; a fixed date keeps builds identical.
const ZIP_DATE = new Date(2027, 0, 1);

const round = (value) => Math.round(value * 1000) / 1000 || 0;
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

function rigby(...args) {
  return execFileSync(process.execPath, [join(rigby2d, 'bin/rigby.js'), ...args, '--json'], { encoding: 'utf8' });
}

/** Cuts a full-canvas layer down to its visible pixels; `left` and `top` are its place on the canvas. */
async function trimLayer(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let [left, top, right, bottom] = [info.width, info.height, -1, -1];
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (!data[(y * info.width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) throw new Error(`${file} is empty`);
  const box = { left, top, width: right - left + 1, height: bottom - top + 1 };
  return { ...box, png: await sharp(file).extract(box).png().toBuffer() };
}

/** Rest transforms of the bones in skeleton space: y up, `origin` at (0, 0). */
function restBones({ origin, bones }) {
  const rest = new Map();
  for (const { name, at, to } of bones) {
    const [dx, dy] = to ? [to[0] - at[0], at[1] - to[1]] : [0, 0];
    rest.set(name, {
      x: at[0] - origin[0],
      y: origin[1] - at[1],
      rotation: (Math.atan2(dy, dx) * 180) / Math.PI,
      length: Math.hypot(dx, dy),
    });
  }
  return rest;
}

/** A point or direction of skeleton space as seen from a resting bone. */
function toLocal(bone, { x, y, rotation = 0 }) {
  const angle = (-bone.rotation * Math.PI) / 180;
  const [dx, dy] = [x - bone.x, y - bone.y];
  return {
    x: round(dx * Math.cos(angle) - dy * Math.sin(angle)),
    y: round(dx * Math.sin(angle) + dy * Math.cos(angle)),
    rotation: round(rotation - bone.rotation),
  };
}

const attachmentsOf = (rig, slot) => rig.slots[slot].attachments ?? [slot];

/** Skeleton JSON with the bones, and every layer as a flat picture on its slot, where it was drawn. */
function seedSkeleton(rig, parts, layers) {
  const rest = restBones(rig);
  const bones = rig.bones.map(({ name, parent, inherit }) => {
    const bone = rest.get(name);
    const place = parent ? toLocal(rest.get(parent), bone) : bone;
    return { name, ...(parent && { parent }), ...place, length: round(bone.length), ...(inherit && { inherit }) };
  });

  const depth = (slot) => parts[attachmentsOf(rig, slot)[0]].z;
  const names = Object.keys(rig.slots).sort((a, b) => depth(a) - depth(b));
  const slots = names.map((name) => ({ name, bone: rig.slots[name].bone, attachment: attachmentsOf(rig, name)[0] }));

  const attachments = {};
  for (const { name: slot, bone } of slots) {
    attachments[slot] = {};
    for (const name of attachmentsOf(rig, slot)) {
      const { left, top, width, height } = layers.get(name);
      const centre = { x: left + width / 2 - rig.origin[0], y: rig.origin[1] - top - height / 2 };
      attachments[slot][name] = { path: `${rig.art}/${name}`, ...toLocal(rest.get(bone), centre), width, height };
    }
  }
  return {
    skeleton: { spine: '4.3.00', images: './images/' },
    bones,
    slots,
    skins: [{ name: rig.art, attachments }],
  };
}

/** Weights that hand over from one bone to another between two x positions of the source picture. */
function blendWeights(rig, slot, { from, to, x: [start, end] }, mesh) {
  const bone = restBones(rig).get(rig.slots[slot].bone);
  const angle = (bone.rotation * Math.PI) / 180;
  const count = mesh.uvs.length / 2;
  if (mesh.vertices.length !== count * 2) throw new Error(`${slot}: expected a mesh without weights`);
  return Array.from({ length: count }, (_, i) => {
    const [vx, vy] = mesh.vertices.slice(i * 2, i * 2 + 2);
    const pictureX = rig.origin[0] + bone.x + vx * Math.cos(angle) - vy * Math.sin(angle);
    const weight = round(Math.min(1, Math.max(0, (pictureX - start) / (end - start))));
    return [{ bone: from, weight: round(1 - weight) }, { bone: to, weight }].filter((w) => w.weight > 0);
  });
}

function animationEdits(animations) {
  const edits = [];
  for (const [animation, { duration, tracks }] of Object.entries(animations)) {
    edits.push({ op: 'add_animation', name: animation, duration });
    for (const { bone, channel, slot, keys } of tracks) {
      for (const [time, value, curve = 'linear'] of keys) {
        if (time > duration) throw new Error(`${animation}: a key at ${time}s is past its end`);
        if (slot) {
          edits.push({ op: 'set_attachment_key', animation, slot, time, attachment: value });
          continue;
        }
        const values = channel === 'rotate' ? { value } : { x: value[0], y: value[1] };
        edits.push({ op: 'set_bone_key', animation, bone, channel, time, ...values, curve });
      }
    }
  }
  return edits;
}

async function main() {
  if (!existsSync(join(rigby2d, 'node_modules'))) {
    throw new Error(`Rigby2D is not installed: run "pnpm --filter @tarry/pet vendor", then "npm ci" in ${rigby2d}`);
  }
  const rig = await readJson(join(art, 'rig.json'));
  const { about: _, ...animations } = await readJson(join(art, 'animations.json'));
  const { parts } = await readJson(join(art, rig.art, 'parts.json'));

  const temp = await mkdtemp(join(tmpdir(), 'puppy-rig-'));
  try {
    const images = join(temp, 'images', rig.art);
    await mkdir(images, { recursive: true });
    const layers = new Map();
    for (const name of Object.keys(rig.slots).flatMap((slot) => attachmentsOf(rig, slot))) {
      const layer = await trimLayer(join(art, rig.art, 'layers', `${name}.png`));
      layers.set(name, layer);
      await writeFile(join(images, `${name}.png`), layer.png);
    }

    const seed = join(temp, 'puppy.json');
    await writeFile(seed, JSON.stringify(seedSkeleton(rig, parts, layers)));
    const work = join(temp, 'puppy.rigby');
    rigby('convert', seed, work);

    const edit = async (operations) => {
      const file = join(temp, 'edits.json');
      await writeFile(file, JSON.stringify({ path: work, operations }));
      rigby('call', 'batch_edit', '--args-file', file);
    };

    const target = (slot) => ({ slot, attachment: slot, skin: rig.art });
    const meshes = Object.entries(rig.meshes);
    await edit(meshes.map(([slot, { spacing }]) => ({ op: 'make_mesh', ...target(slot), mode: 'grid', spacing })));

    const meshed = join(temp, 'meshed.json');
    rigby('convert', work, meshed);
    const { attachments } = (await readJson(meshed)).skins.find((skin) => skin.name === rig.art);
    await edit([
      ...meshes.map(([slot, { bones, blend }]) => {
        if (bones) return { op: 'auto_weight', ...target(slot), bones };
        const weights = blendWeights(rig, slot, blend, attachments[slot][slot]);
        return { op: 'set_weights', ...target(slot), vertices: weights.map((_, i) => i), weights };
      }),
      ...Object.entries(rig.physics).map(([name, settings]) => ({ op: 'add_constraint', type: 'physics', name, ...settings })),
      ...animationEdits(animations),
    ]);

    const { unzip, zip } = await import(join(rigby2d, 'src/editor/zip.js'));
    const entries = [...unzip(await readFile(work))].map(([path, bytes]) => ({ path, bytes }));
    await writeFile(workFile, zip(entries, ZIP_DATE));

    await mkdir(assets, { recursive: true });
    rigby('validate', workFile);
    const exported = join(assets, 'puppy.json');
    rigby('export', workFile, '--out', exported, '--force');
    const report = JSON.parse(rigby('validate', exported));
    console.log(`built ${exported}`, JSON.stringify(report));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

await main();

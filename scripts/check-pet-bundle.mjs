#!/usr/bin/env node
/**
 * Checks what a release build carries of the puppy: exactly one 3D model, `dog-v2.glb`, and nothing of the 2D dog.
 *
 *   pnpm check:pet-bundle <dir> [<dir>...]
 *
 * Each folder is one release (a Vite `dist`, an `expo export` output, an unzipped app) and is checked on its own.
 * Metro renames assets to a hash, so files are told apart by content, not by name.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ASSETS = fileURLToPath(new URL('../packages/pet/assets', import.meta.url));
const MODEL = '3d/dog-v2.glb';
const FLAT = ['puppy.atlas', 'puppy.json', 'puppy.png', 'turn/front.png', 'turn/quarter.png'];
/** A region name in the 2D atlas and skeleton: still there when a bundler writes either one into the JavaScript. */
const FLAT_MARK = 'dog-03/ear_l';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isModelName = (path) => /\.(glb|gltf)$/i.test(path);
const isFlatName = (path) => /(^|\/)puppy\.(atlas|json|png)$/i.test(path) || /\.(atlas|skel)$/i.test(path);

/**
 * @param files { path, size, sha256, isModel?, isFlat? }[] : `isModel` and `isFlat` carry what the bytes said
 * @param model { size, sha256 } : the one model a release carries
 * @returns string[] of problems, empty when the release is right
 */
export function checkPetBundle(files, model) {
  const isTheModel = (f) => f.size === model.size && f.sha256 === model.sha256;
  const models = files.filter((f) => f.isModel || isModelName(f.path) || isTheModel(f));
  const problems = files
    .filter((f) => f.isFlat || isFlatName(f.path))
    .map((f) => `${f.path}: the 2D dog is in the release`);
  if (models.length !== 1) {
    const found = models.map((f) => `${f.path} (${f.size} bytes)`).join(', ');
    problems.push(`expected exactly one 3D model, found ${models.length}${found && `: ${found}`}`);
  } else if (!isTheModel(models[0])) {
    problems.push(`${models[0].path}: the 3D model is not ${MODEL} (${models[0].size} bytes, expected ${model.size})`);
  }
  return problems;
}

function readRelease(dir, flatHashes) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      const bytes = readFileSync(path);
      const hash = sha256(bytes);
      return {
        path: relative(dir, path).replaceAll('\\', '/'),
        size: bytes.length,
        sha256: hash,
        isModel: bytes.subarray(0, 4).toString('latin1') === 'glTF',
        isFlat: flatHashes.has(hash) || bytes.includes(FLAT_MARK),
      };
    });
}

function main(dirs) {
  const missing = dirs.filter((dir) => !statSync(dir, { throwIfNoEntry: false })?.isDirectory());
  if (!dirs.length || missing.length) {
    console.error(missing.length ? `not a folder: ${missing.join(', ')}` : 'usage: check-pet-bundle.mjs <dir> [<dir>...]');
    return 2;
  }
  const bytes = readFileSync(join(ASSETS, MODEL));
  const model = { size: bytes.length, sha256: sha256(bytes) };
  const flatHashes = new Set(FLAT.map((name) => sha256(readFileSync(join(ASSETS, name)))));
  let status = 0;
  for (const dir of dirs) {
    const problems = checkPetBundle(readRelease(dir, flatHashes), model);
    if (problems.length) status = 1;
    for (const problem of problems) console.error(`${dir}: ${problem}`);
    if (!problems.length) console.log(`${dir}: ok, one model (${MODEL}) and no 2D dog`);
  }
  return status;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}

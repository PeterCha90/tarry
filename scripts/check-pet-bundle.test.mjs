import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkPetBundle } from './check-pet-bundle.mjs';

const model = { size: 4031364, sha256: 'm' };
test('one model and nothing of the 2D dog', () => {
  assert.deepEqual(checkPetBundle([{ path: 'assets/x.glb', size: 4031364, sha256: 'm' }], model), []);
  assert.equal(checkPetBundle([], model).length, 1);                                             // no dog at all
  assert.equal(checkPetBundle([{ path: 'a.glb', size: 1, sha256: 'z' }, { path: 'b.glb', size: 4031364, sha256: 'm' }], model).length, 1);
  assert.equal(checkPetBundle([{ path: 'a', size: 4031364, sha256: 'm' }, { path: 'puppy.atlas', size: 9, sha256: 'q' }], model).length, 1);
});

test('one model that is not dog-v2 is a problem', () => {
  assert.equal(checkPetBundle([{ path: 'a.glb', size: 4396096, sha256: 'old' }], model).length, 1);
});

test('any atlas or skeleton file is the 2D dog, hashed or not', () => {
  const dog = { path: 'x.glb', size: 4031364, sha256: 'm' };
  assert.equal(checkPetBundle([dog, { path: 'assets/x.skel', size: 5, sha256: 'z' }], model).length, 1);
  assert.equal(checkPetBundle([dog, { path: 'assets/x-1a2b.atlas', size: 5, sha256: 'z' }], model).length, 1);
  assert.equal(checkPetBundle([dog, { path: 'assets/X.SKEL', size: 5, sha256: 'z' }], model).length, 1);
});

test('what the reader saw in the bytes counts, whatever the file is called', () => {
  const dog = { path: 'x.glb', size: 4031364, sha256: 'm' };
  assert.equal(checkPetBundle([dog, { path: 'assets/0f3a', size: 5, sha256: 'z', isModel: true }], model).length, 1);
  assert.equal(checkPetBundle([dog, { path: 'assets/0f3a', size: 5, sha256: 'z', isFlat: true }], model).length, 1);
});

// The command line, on real files.
const root = fileURLToPath(new URL('..', import.meta.url));
const assets = join(root, 'packages/pet/assets');
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A release folder holding dog-v2 under a hashed name, as Metro leaves it, plus `extra` files. */
function bundle(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pet-bundle-'));
  made.push(dir);
  mkdirSync(join(dir, 'assets'));
  cpSync(join(assets, '3d/dog-v2.glb'), join(dir, 'assets/9c1d5e'));
  for (const [name, from] of Object.entries(extra)) {
    if (Buffer.isBuffer(from)) writeFileSync(join(dir, name), from);
    else cpSync(join(assets, from), join(dir, name));
  }
  return dir;
}
const run = (...dirs) => spawnSync(process.execPath, [join(root, 'scripts/check-pet-bundle.mjs'), ...dirs], { encoding: 'utf8' });

test('command line: a clean release passes', () => {
  const result = run(bundle({ 'assets/app.js': Buffer.from('console.log(1)') }));
  assert.equal(result.status, 0, result.stderr);
});

test('command line: finds a second model and the 2D dog under hashed names and inside a bundle', () => {
  for (const extra of [
    { 'assets/77aa': '3d/dog.glb' },
    { 'assets/77aa': 'puppy.atlas' },
    { 'assets/77aa': 'puppy.json' },
    { 'assets/77aa': 'puppy.png' },
    { 'assets/77aa': 'turn/front.png' },
    { 'assets/77aa': 'turn/quarter.png' },
    { 'assets/app.hbc': Buffer.from('xx\0dog-03/ear_l\0yy') },
  ]) {
    const result = run(bundle(extra));
    assert.equal(result.status, 1, `${JSON.stringify(Object.keys(extra))} ${result.stdout}`);
    assert.match(result.stderr, /assets\//);
  }
});

test('command line: every folder is checked on its own', () => {
  const empty = mkdtempSync(join(tmpdir(), 'pet-bundle-'));
  made.push(empty);
  const result = run(bundle(), empty);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(empty));
});

test('command line: no folder, or a missing one, is an error', () => {
  assert.equal(run().status, 2);
  assert.equal(run(join(tmpdir(), 'pet-bundle-not-there')).status, 2);
});

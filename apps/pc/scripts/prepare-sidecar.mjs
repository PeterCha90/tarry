#!/usr/bin/env node
// Builds @tarry/runtime as a single executable and copies it to the path Tauri's `externalBin`
// expects: src-tauri/binaries/tarry-runtime-<target-triple>[.exe].
//
//   node scripts/prepare-sidecar.mjs            build (when stale) + copy for the host triple
//   node scripts/prepare-sidecar.mjs --force    always rebuild
//   TARRY_SKIP_SIDECAR_BUILD=1 ...              only fall back to the placeholder if nothing exists
//
// `bun build --compile` produces a binary for the machine running it, so the target triple is the
// host's (cross builds: run this on the target OS/arch). The placeholder script from
// ensure-sidecars.mjs is used only when the real build is impossible (no bun) and no binary exists.
import { execSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..', '..');
const runtime = join(repo, 'apps', 'runtime');
const binDir = join(here, '..', 'src-tauri', 'binaries');
const force = process.argv.includes('--force');

function hostTriple() {
  if (process.env.TAURI_ENV_TARGET_TRIPLE) return process.env.TAURI_ENV_TARGET_TRIPLE;
  const out = execSync('rustc -vV', { encoding: 'utf8' });
  const m = /host:\s*(\S+)/.exec(out);
  if (!m) throw new Error('could not determine host target triple');
  return m[1];
}

function newest(dir) {
  let t = 0;
  if (!existsSync(dir)) return t;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

function isPlaceholder(file) {
  try {
    return readFileSync(file).subarray(0, 2).toString() === '#!';
  } catch {
    return false;
  }
}

const triple = hostTriple();
const win = triple.includes('windows');
const target = join(binDir, `tarry-runtime-${triple}${win ? '.exe' : ''}`);
const built = join(runtime, 'dist', win ? 'tarry-runtime-bun.exe' : 'tarry-runtime-bun');
mkdirSync(binDir, { recursive: true });

const sourcesTime = Math.max(
  newest(join(runtime, 'src')),
  newest(join(repo, 'packages', 'shared', 'src')),
  newest(join(repo, 'packages', 'a2ui', 'src')),
);
const stale = !existsSync(built) || statSync(built).mtimeMs < sourcesTime;

if (process.env.TARRY_SKIP_SIDECAR_BUILD !== '1' && (force || stale)) {
  console.log('[prepare-sidecar] building @tarry/runtime (bun build --compile)');
  execSync('node scripts/ensure-packages.mjs', { cwd: join(here, '..'), stdio: 'inherit' });
  const r = spawnSync('pnpm', ['--filter', '@tarry/runtime', 'build:bun'], { cwd: repo, stdio: 'inherit' });
  if (r.status !== 0) {
    console.warn('[prepare-sidecar] runtime build failed');
  }
}

if (existsSync(built)) {
  if (!existsSync(target) || statSync(target).mtimeMs < statSync(built).mtimeMs || isPlaceholder(target)) {
    copyFileSync(built, target);
    chmodSync(target, 0o755);
    console.log(`[prepare-sidecar] ${target} <- ${built}`);
  } else {
    console.log(`[prepare-sidecar] ${target} is up to date`);
  }
} else if (existsSync(target)) {
  console.warn(`[prepare-sidecar] no built runtime; keeping existing ${target}${isPlaceholder(target) ? ' (placeholder)' : ''}`);
} else {
  console.warn('[prepare-sidecar] no runtime binary: falling back to the placeholder (ensure-sidecars)');
  execSync('node scripts/ensure-sidecars.mjs', { cwd: join(here, '..'), stdio: 'inherit' });
}

// ai-memory (optional memory sidecar): pinned, checksum-verified release next to the runtime.
// A failed download keeps the build going; the app then reports memory as unavailable.
try {
  execSync('node scripts/fetch-ai-memory.mjs', { cwd: join(here, '..'), stdio: 'inherit' });
} catch {
  console.warn('[prepare-sidecar] ai-memory fetch failed; falling back to the placeholder (ensure-sidecars)');
  execSync('node scripts/ensure-sidecars.mjs', { cwd: join(here, '..'), stdio: 'inherit' });
}

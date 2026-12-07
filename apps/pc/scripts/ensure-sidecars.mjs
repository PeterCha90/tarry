#!/usr/bin/env node
// Tauri's externalBin needs `binaries/tarry-runtime-<target-triple>` to exist at build time.
// Until the real @tarry/runtime binary is produced, copy a placeholder shell script for the
// host triple (macOS / Linux). Existing files are never overwritten, so a real build wins.
// Windows needs a real tarry-runtime-<triple>.exe (a shell script cannot stand in for it).
import { chmodSync, copyFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri', 'binaries');

function hostTriple() {
  if (process.env.TAURI_ENV_TARGET_TRIPLE) return process.env.TAURI_ENV_TARGET_TRIPLE;
  const out = execSync('rustc -vV', { encoding: 'utf8' });
  const m = /host:\s*(\S+)/.exec(out);
  if (!m) throw new Error('could not determine host target triple');
  return m[1];
}

const triple = hostTriple();
if (triple.includes('windows')) {
  const exe = join(root, `tarry-runtime-${triple}.exe`);
  if (!existsSync(exe)) {
    console.warn(`[ensure-sidecars] ${exe} missing: build @tarry/runtime for Windows first.`);
  }
} else {
  for (const name of ['tarry-runtime', 'ai-memory']) {
    const target = join(root, `${name}-${triple}`);
    if (!existsSync(target)) {
      copyFileSync(join(root, `${name}-placeholder.sh`), target);
      chmodSync(target, 0o755);
      console.log(`[ensure-sidecars] created placeholder ${target}`);
    }
  }
}

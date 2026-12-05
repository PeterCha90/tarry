#!/usr/bin/env node
// @tarry/shared is consumed from `dist` (like Metro/Node will). Build it when missing or stale.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'shared');

function newest(dir) {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

const dist = join(pkg, 'dist', 'index.js');
if (!existsSync(dist) || statSync(dist).mtimeMs < newest(join(pkg, 'src'))) {
  console.log('[ensure-shared] building @tarry/shared');
  execSync('pnpm build', { cwd: pkg, stdio: 'inherit' });
}

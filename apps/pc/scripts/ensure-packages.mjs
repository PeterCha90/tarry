#!/usr/bin/env node
// Workspace packages are consumed from `dist` (like Metro/Node will). Build the ones that are
// missing or stale, in dependency order.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** [directory, entry that proves the build exists, build command] */
const PACKAGES = [
  ['packages/shared', 'dist/index.js', 'pnpm build'],
  ['packages/a2ui', 'dist/index.js', 'pnpm build'],
  ['packages/client', 'dist/index.js', 'pnpm build'],
  ['packages/a2ui-react', 'dist/index.js', 'pnpm build'],
  ['packages/notepad-editor', 'dist/index.js', 'pnpm build'],
  ['packages/pet', 'dist/index.js', 'pnpm build'],
  // the relay package's `build` also dry-runs a wrangler deploy: only compile the client library
  ['apps/relay', 'dist/client.js', 'pnpm exec tsc -p tsconfig.build.json'],
];

function newest(dir) {
  let t = 0;
  if (!existsSync(dir)) return t;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

for (const [dir, entry, cmd] of PACKAGES) {
  const pkg = join(repo, dir);
  const dist = join(pkg, entry);
  if (!existsSync(dist) || statSync(dist).mtimeMs < newest(join(pkg, 'src'))) {
    console.log(`[ensure-packages] building ${dir}`);
    execSync(cmd, { cwd: pkg, stdio: 'inherit' });
  }
}

// Bundles the runtime into a single file for the Tauri sidecar.
//   node scripts/bundle.mjs          -> dist/tarry-runtime.mjs (run with `node`, Node >= 24)
//   node scripts/bundle.mjs --bun    -> additionally dist/tarry-runtime-bun (single executable via `bun build --compile`)
//   TARRY_BUN_TARGET=bun-windows-x64 node scripts/bundle.mjs --bun
//                                    -> dist/tarry-runtime-bun-bun-windows-x64.exe (cross-compiled for another OS/arch)
import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'tarry-runtime.mjs');
mkdirSync(join(root, 'dist'), { recursive: true });

await build({
  entryPoints: [join(root, 'src', 'main.ts')],
  outfile: out,
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  // Some CJS dependencies call require(); give the ESM bundle a real one.
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __tarryCreateRequire } from 'node:module';\nconst require = __tarryCreateRequire(import.meta.url);",
  },
  // ws' optional native accelerators; Node 24 has a built-in WebSocket anyway.
  external: ['bufferutil', 'utf-8-validate'],
  logLevel: 'info',
});
console.log(`wrote ${out} (${(statSync(out).size / 1024 / 1024).toFixed(2)} MB)`);

if (process.argv.includes('--bun')) {
  const cross = process.env.TARRY_BUN_TARGET;
  const outfile = cross ? `tarry-runtime-bun-${cross}${cross.includes('windows') ? '.exe' : ''}` : 'tarry-runtime-bun';
  const args = ['build', join(root, 'src', 'main.ts'), '--compile', '--outfile', join(root, 'dist', outfile)];
  if (cross) args.push(`--target=${cross}`);
  const r = spawnSync('bun', args, {
    stdio: 'inherit',
    cwd: root,
  });
  if (r.status !== 0) {
    console.error('bun build --compile failed (the Node bundle above is still usable)');
    process.exit(r.status ?? 1);
  }
}

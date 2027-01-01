// Copies the Rigby2D runtime (MIT OR Apache-2.0) at a pinned tag into vendor/rigby2d, unmodified.
// The hand-written *.d.ts files next to the copied code are ours and are left alone.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAG = 'v0.6.2';
const REPO = 'https://github.com/jaisurya-dev-art/rigby2d';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const source = join(root, '.cache/rigby2d');
const target = fileURLToPath(new URL('../vendor/rigby2d', import.meta.url));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

if (!existsSync(source)) git('clone', '--depth', '1', '--branch', TAG, REPO, source);
// Fails if the cached clone is at some other version.
const commit = git('-C', source, 'rev-list', '-n', '1', TAG);
if (git('-C', source, 'rev-parse', 'HEAD') !== commit) {
  throw new Error(`${source} is not at ${TAG}: delete it and run again`);
}

mkdirSync(join(target, 'core'), { recursive: true });
mkdirSync(join(target, 'webgl'), { recursive: true });
for (const file of readdirSync(join(target, 'core'))) {
  if (file.endsWith('.js')) rmSync(join(target, 'core', file));
}
cpSync(join(source, 'src/core'), join(target, 'core'), { recursive: true });
cpSync(join(source, 'src/webgl/renderer.js'), join(target, 'webgl/renderer.js'));
for (const file of ['LICENSE-MIT', 'LICENSE-APACHE']) cpSync(join(source, file), join(target, file));

writeFileSync(
  join(target, 'README.md'),
  `# Rigby2D runtime (vendored)

Source: ${REPO}
Tag: \`${TAG}\`
Commit: \`${commit}\`
License: MIT OR Apache-2.0 (see \`LICENSE-MIT\`, \`LICENSE-APACHE\`)

Copied unmodified: \`src/core\` to \`core/\`, \`src/webgl/renderer.js\` to \`webgl/renderer.js\`.
Do not edit the \`.js\` files; run \`pnpm --filter @tarry/pet vendor\` to copy them again.
The \`.d.ts\` files are Tarry's own type declarations for the parts it uses.
`,
);
console.log(`vendored Rigby2D ${TAG} (${commit})`);

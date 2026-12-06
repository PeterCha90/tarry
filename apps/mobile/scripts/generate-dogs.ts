// Regenerates assets/dogs/dog-XX.svg from src/assets/dogSpec.ts.
// Run: node scripts/generate-dogs.ts   (Node 24 strips types natively)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOG_SPECS, dogSvgString } from '../src/assets/dogSpec.ts';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'dogs');
mkdirSync(outDir, { recursive: true });
for (const spec of DOG_SPECS) {
  writeFileSync(join(outDir, `${spec.id}.svg`), dogSvgString(spec));
}
console.log(`wrote ${DOG_SPECS.length} svg files to ${outDir}`);

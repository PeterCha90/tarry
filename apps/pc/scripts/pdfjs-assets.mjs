#!/usr/bin/env node
// The PDF preview reads a few data files while it draws: character maps (Korean, Japanese and Chinese PDFs
// are unreadable without them), the 14 standard fonts, and the image decoders. pdf.js fetches them by name
// from a folder, so they are copied into `public/pdfjs/` (served as-is, ignored by git) instead of bundled.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkgJson = createRequire(import.meta.url).resolve('pdfjs-dist/package.json');
const src = dirname(pkgJson);
const out = join(app, 'public', 'pdfjs');
const version = JSON.parse(readFileSync(pkgJson, 'utf8')).version;
const stamp = join(out, 'VERSION');

if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== version) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'wasm'), { recursive: true });
  cpSync(join(src, 'cmaps'), join(out, 'cmaps'), { recursive: true });
  cpSync(join(src, 'standard_fonts'), join(out, 'standard_fonts'), { recursive: true });
  // The app's content policy does not allow WebAssembly, so only the plain-script decoders are shipped.
  for (const f of ['openjpeg_nowasm_fallback.js', 'jbig2_nowasm_fallback.js']) cpSync(join(src, 'wasm', f), join(out, 'wasm', f));
  writeFileSync(stamp, version);
  console.log(`[pdfjs-assets] copied pdf.js ${version} data files`);
}

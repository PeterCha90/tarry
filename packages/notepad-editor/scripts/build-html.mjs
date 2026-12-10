#!/usr/bin/env node
// Bundles src/web/main.ts into one IIFE and inlines it, together with the CSS, into a single HTML
// string. The result is written as dist/html.js (`export const editorHtml`) so React Native can
// pass it to `<WebView source={{ html }} />` without any file or network access.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const result = await build({
  root,
  configFile: false,
  logLevel: 'warn',
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: true,
    cssCodeSplit: false,
    lib: { entry: resolve(root, 'src/web/main.ts'), name: 'NotepadPage', formats: ['iife'], fileName: 'page' },
  },
});

const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
const chunks = outputs.filter((o) => o.type === 'chunk');
if (chunks.length !== 1) throw new Error(`expected exactly one JS chunk, got ${chunks.length}`);
// A literal "</script" inside the bundle would end the inline script early.
const js = chunks[0].code.replace(/<\/script/gi, '<\\/script');

const css = [readFileSync(resolve(root, 'src/styles.css'), 'utf8'), readFileSync(resolve(root, 'src/web/page.css'), 'utf8')]
  .join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s+/g, ' ')
  .trim();

const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<style>${css}</style>
</head>
<body>
<div id="editor" class="np-root"></div>
<script>${js}</script>
</body>
</html>
`;

const dist = resolve(root, 'dist');
mkdirSync(dist, { recursive: true });
writeFileSync(resolve(dist, 'html.js'), `export const editorHtml = ${JSON.stringify(html)};\n`);
writeFileSync(
  resolve(dist, 'html.d.ts'),
  '/** The whole editor page (HTML, CSS and JavaScript inlined) for `<WebView source={{ html: editorHtml }} />`. */\nexport declare const editorHtml: string;\n',
);
writeFileSync(resolve(dist, 'index.html'), html);
console.log(`[notepad-editor] dist/html.js ${(html.length / 1024).toFixed(0)} KiB`);

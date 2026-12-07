#!/usr/bin/env node
// English UI screenshots on the mock data (device language en-US => the app starts in English):
//   node scripts/screenshots-en.mjs [outDir]   (default: docs/notes/i18n-pc-en-*.png)
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { launch } from './browser.mjs';

process.env.VITE_TARRY_MOCK = '1';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] ?? join(root, '..', '..', 'docs', 'notes');
mkdirSync(out, { recursive: true });

const server = await createServer({ root, server: { port: 1432, strictPort: false, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const base = `http://127.0.0.1:${server.config.server.port}`;
const browser = await launch();
const IN = 'signedIn=1&core=online&google=1&stream=0';

async function shot(name, path, before) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light', deviceScaleFactor: 1.5, locale: 'en-US' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.goto(`${base}${path}`);
  await page.waitForTimeout(500);
  if (before) await before(page);
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(out, `i18n-pc-en-${name}.png`) });
  await ctx.close();
  console.log('saved', name);
}

await shot('auth', '/auth?stream=0');
await shot('chat', `/chat?${IN}`);
await shot('todo', `/todo?${IN}`);
await shot('calendar', `/calendar?${IN}`);
await shot('settings', `/settings?${IN}`, async (page) => {
  await page.getByRole('heading', { name: '언어 / Language' }).scrollIntoViewIfNeeded();
});

await browser.close();
await server.close();

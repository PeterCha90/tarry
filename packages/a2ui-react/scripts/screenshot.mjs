// Builds the playground, serves it, and screenshots it with Playwright's Chromium.
// Usage: node scripts/screenshot.mjs [output.png] [--dark] [--en]
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const config = resolve(here, '../playground/vite.config.ts');
const args = process.argv.slice(2);
const dark = args.includes('--dark');
const en = args.includes('--en');
const out = resolve(args.find((a) => !a.startsWith('--')) ?? resolve(here, '../playground/screenshot.png'));

await build({ configFile: config, logLevel: 'warn' });
const server = await preview({ configFile: config, preview: { port: 5198, strictPort: true } });
const url = (server.resolvedUrls?.local[0] ?? 'http://localhost:5198/') + (en ? '?lang=en' : '');

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: dark ? 'dark' : 'light', locale: en ? 'en-US' : 'ko-KR' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // No network in CI/sandbox: serve placeholder art for the sample Image.
  await page.route('https://placehold.co/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#E8833A"/><text x="320" y="195" font-size="56" font-family="sans-serif" fill="#fff" text-anchor="middle">Tarry</text></svg>',
    }),
  );
  await page.goto(url, { waitUntil: 'networkidle' });
  // A fixed footer would repeat across a full-page capture.
  await page.addStyleTag({ content: '.pg-log{position:static !important}' });
  await page.waitForSelector('.a2ui-root');
  // Let the lazy Vega chunk finish drawing.
  await page.waitForSelector('.a2-vega svg, .a2-vega canvas', { timeout: 15000 }).catch(() => errors.push('VegaChart did not draw'));
  await page.waitForTimeout(500);
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out, fullPage: true });
  console.log(`saved ${out}`);
  if (errors.length) {
    console.error('page errors:\n' + errors.join('\n'));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}

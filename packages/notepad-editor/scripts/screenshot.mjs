// Opens the built phone page (dist/index.html) in Playwright's Chromium at phone size, types a few
// Markdown shortcuts and saves a screenshot. Run `pnpm build` first.
// Usage: node scripts/screenshot.mjs [output.png]
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? resolve(here, '../notepad-editor-page.png'));
const page_url = pathToFileURL(resolve(here, '../dist/index.html')).href;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 640 }, deviceScaleFactor: 2 });
  const errors = [];
  const requests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('request', (r) => !r.url().startsWith('file:') && !r.url().startsWith('data:') && requests.push(r.url()));

  await page.goto(page_url);
  await page.waitForSelector('.ProseMirror');
  await page.click('.ProseMirror');
  await page.keyboard.type('# Shopping');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- hello');
  await page.keyboard.press('Enter');
  await page.keyboard.type('[ ] milk');
  await page.keyboard.press('Enter');
  await page.keyboard.type('eggs');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('a -> b <- c => d... **bold** and `code` -- not a dash');
  await page.keyboard.press('Enter');
  await page.keyboard.type('| a quote');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('---');
  await page.waitForTimeout(300);

  const html = await page.innerHTML('.ProseMirror');
  const checks = {
    heading: /<h1[^>]*>Shopping/.test(html),
    bullet: /<ul[^>]*>\s*<li[^>]*>\s*<p[^>]*>hello/.test(html),
    task: html.includes('type="checkbox"'),
    arrows: html.includes('a → b ← c ⇒ d…'),
    bold: html.includes('<strong>bold</strong>'),
    code: html.includes('<code>code</code>'),
    doubleDash: html.includes('not a dash'),
    quote: html.includes('<blockquote'),
    rule: html.includes('<hr'),
  };
  console.log(JSON.stringify(checks));
  console.log('network requests:', requests.length ? requests : 'none');
  if (errors.length) console.log('errors:', errors);

  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out });
  console.log('saved', out);
  if (Object.values(checks).includes(false) || errors.length || requests.length) process.exitCode = 1;
} finally {
  await browser.close();
}

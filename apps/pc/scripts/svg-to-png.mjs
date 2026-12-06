#!/usr/bin/env node
// Render an SVG to PNG with Playwright Chromium: node scripts/svg-to-png.mjs in.svg out.png [size]
import { readFileSync } from 'node:fs';
import { launch } from './browser.mjs';

const [input, output, sizeArg] = process.argv.slice(2);
if (!input || !output) throw new Error('usage: svg-to-png.mjs in.svg out.png [size]');
const size = Number(sizeArg ?? 1024);
const svg = readFileSync(input, 'utf8');
const browser = await launch();
const page = await browser.newPage({ viewport: { width: size, height: size } });
await page.setContent(
  `<html><body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px">${svg.replace(
    /<svg /,
    `<svg style="width:${size}px;height:${size}px" `,
  )}</div></body></html>`,
);
await page.screenshot({ path: output, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
await browser.close();

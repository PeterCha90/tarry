#!/usr/bin/env node
// Starts the Vite dev server, drives the mock-backed app with Playwright Chromium and saves
// screenshots: node scripts/screenshots.mjs [outDir]
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { launch } from './browser.mjs';

// the mock data adapter is only used with VITE_TARRY_MOCK=1
process.env.VITE_TARRY_MOCK = '1';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] ?? join(root, '..', '..', 'docs', 'notes');
mkdirSync(out, { recursive: true });

const server = await createServer({ root, server: { port: 1431, strictPort: false, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const base = `http://127.0.0.1:${server.config.server.port}`;
const browser = await launch();

async function open(path, { scheme = 'light', width = 1280, height = 800 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 1.5, locale: 'ko-KR' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.goto(`${base}${path}`);
  await page.waitForTimeout(400);
  return { page, ctx };
}
async function shot(name, path, opts, before) {
  const { page, ctx } = await open(path, opts);
  if (before) await before(page);
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(out, `pc-${name}.png`) });
  await ctx.close();
  console.log('saved', name);
}

const IN = 'signedIn=1&core=online&google=1&stream=0';

await shot('auth', '/auth?stream=0');
await shot('auth-dark', '/auth?stream=0', { scheme: 'dark' });

// onboarding wizard
{
  const { page, ctx } = await open('/?signedIn=1&stream=0');
  const snap = async (n) => { await page.waitForTimeout(450); await page.screenshot({ path: join(out, `pc-onboarding-${n}.png`) }); console.log('saved onboarding', n); };
  await snap('1-welcome');
  await page.getByRole('button', { name: '시작하기' }).click();
  await snap('2-register');
  await page.getByRole('button', { name: '이 PC를 Core로 등록' }).click();
  await page.getByText('쓸 AI 도구를 골라요').waitFor();
  await snap('3-engines');
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await page.getByText('복구 키를 보관해 주세요').waitFor();
  await snap('4-recovery');
  await page.getByLabel('복구 키를 안전한 곳에 적어 두었어요').check();
  await page.getByRole('button', { name: '다음: 확인하기' }).click();
  await page.getByText('복구 키를 잘 적어 두셨는지 확인해요').waitFor();
  await snap('4b-recovery-confirm');
  // read the words straight from the mock native key: go back and read the grid
  await page.getByRole('button', { name: '키 다시 보기' }).click();
  const words = await page.locator('.recovery-word .mono').allTextContents();
  await page.getByRole('button', { name: '다음: 확인하기' }).isEnabled().catch(() => {});
  await page.getByLabel('복구 키를 안전한 곳에 적어 두었어요').check();
  await page.getByRole('button', { name: '다음: 확인하기' }).click();
  const labels = await page.locator('.confirm-grid label').allTextContents();
  for (const [i, l] of labels.entries()) {
    const idx = Number(/(\d+)번째/.exec(l)[1]) - 1;
    await page.locator(`#confirm-${i}`).fill(words[idx]);
  }
  await page.getByRole('button', { name: '확인했어요' }).click();
  await page.getByText('비서의 얼굴과 이름을 정해요').waitFor();
  await page.getByRole('radio', { name: '코기' }).click();
  await snap('5-profile');
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await page.getByText('모바일 앱을 연결해요').waitFor();
  await snap('6-pairing');
  await ctx.close();
}

await shot('chat', `/chat?${IN}`);
await shot('chat-dark', `/chat?${IN}`, { scheme: 'dark' });
await shot('chat-collapsed', `/chat?${IN}`, {}, async (page) => {
  await page.getByRole('button', { name: '사이드바 접기' }).click();
  await page.getByRole('button', { name: '대화 목록 접기' }).click();
});
await shot('chat-collapsed-dark', `/chat?${IN}`, { scheme: 'dark' }, async (page) => {
  await page.getByRole('button', { name: '사이드바 접기' }).click();
  await page.getByRole('button', { name: '대화 목록 접기' }).click();
});
await shot('todo-rail', `/todo?${IN}`, {}, async (page) => {
  await page.getByRole('button', { name: '사이드바 접기' }).click();
});
// pupils follow the pointer: park it in a corner and let the easing settle
await shot('chat-look-corner', `/chat?${IN}`, {}, async (page) => {
  await page.mouse.move(60, 780);
  await page.waitForTimeout(700);
});
// scrolled: the avatar stays fixed at full size while messages pass underneath it
await shot('chat-scrolled', `/chat?${IN}`, { height: 560 }, async (page) => {
  await page.locator('.messages').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.waitForTimeout(400);
});
// work steps live in a collapsed accordion under the final message
await shot('chat-steps-open', `/chat?${IN}`, {}, async (page) => {
  await page.locator('.work-toggle').first().click();
});
// editing one of my own messages in place
await shot('chat-edit', `/chat?${IN}`, {}, async (page) => {
  await page.locator('.bubble-row').first().hover();
  await page.getByRole('button', { name: '메시지 수정' }).first().click();
  await page.waitForTimeout(300);
});
// drag the column edges: list wider by 80px, sidebar wider by 40px
await shot('chat-resized', `/chat?${IN}`, {}, async (page) => {
  for (const [name, dx] of [['대화 목록 너비', -80], ['사이드바 너비', 40]]) {
    const box = await page.getByRole('separator', { name }).boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + 300;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y);
    await page.mouse.move(x + dx, y);
    await page.mouse.up();
  }
  const w = await page.evaluate(() => [localStorage.getItem('tarry.pc.sidebarWidth'), localStorage.getItem('tarry.pc.convsWidth')]);
  console.log('resized widths (sidebar, list):', w.join(', '));
});
// overlay scrollbar: scroll the message list and hover it so the thumb shows
await shot('chat-scrollbar', `/chat?${IN}`, { height: 520 }, async (page) => {
  const list = page.locator('.messages');
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight / 3));
  const box = await list.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(300);
});
await shot('chat-streaming', `/chat?signedIn=1&core=online&stream=60`, {}, async (page) => {
  await page.getByLabel('메시지 입력').fill('https://tauri.app 나중에 볼래');
  await page.getByRole('button', { name: '보내기' }).click();
  await page.waitForTimeout(900);
});
await shot('chat-offline', `/chat?signedIn=1&core=offline&stream=0`, {}, async (page) => {
  await page.getByLabel('메시지 입력').fill('내일 오후 3시 회의 일정 잡아줘');
  await page.getByRole('button', { name: '보내기' }).click();
});
await shot('todo', `/todo?${IN}`);
await shot('todo-dark', `/todo?${IN}`, { scheme: 'dark' });
await shot('todo-edit', `/todo?${IN}`, {}, async (page) => {
  await page.getByText('분기 보고서 초안 쓰기').click();
});
await shot('bookmark', `/bookmark?${IN}`);
await shot('calendar-month', `/calendar?${IN}`);
await shot('calendar-week', `/calendar?${IN}`, {}, async (page) => {
  await page.getByRole('radio', { name: '주' }).click();
});
await shot('calendar-multi', `/calendar?${IN}`);
await shot('calendar-multi-dark', `/calendar?${IN}`, { scheme: 'dark' });
await shot('calendar-reconnect', `/calendar?${IN}&listcal=0`);
await shot('settings-calendars', `/settings?${IN}`, { height: 760 }, async (page) => {
  await page.locator('#s-gcal').scrollIntoViewIfNeeded();
});
await shot('calendar-gate', `/calendar?signedIn=1&core=online&stream=0`);
await shot('memory', `/memory?${IN}`);
await shot('memory-offline', `/memory?signedIn=1&core=offline&stream=0`);
await shot('settings', `/settings?${IN}`);
await shot('settings-engine', `/settings?${IN}`, { height: 700 }, async (page) => {
  await page.locator('#s-engine').scrollIntoViewIfNeeded();
});
await shot('settings-devices', `/settings?${IN}`, { height: 1000 }, async (page) => {
  await page.locator('#s-devices').scrollIntoViewIfNeeded();
});

await browser.close();
await server.close();

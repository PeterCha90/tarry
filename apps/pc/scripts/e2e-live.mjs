#!/usr/bin/env node
// End-to-end check of the PC app against the LOCAL Supabase stack.
//
//   node scripts/e2e-live.mjs [outDir]
//
// A deployed project is refused unless E2E_REMOTE=1 is set together with E2E_SUPABASE_URL, E2E_ANON_KEY,
// E2E_SERVICE_ROLE_KEY and E2E_RELAY_URL. In that mode the real relay and the real `relay-token` function are
// used, the confirmation code comes from the admin API (the sent mail is not readable from here), and the
// test account is deleted at the end.
//
// What runs for real: the Vite app (live data layer, @tarry/client, A2UI renderer), Supabase auth /
// realtime / Postgres, the compiled runtime sidecar (src-tauri/binaries/tarry-runtime-<triple>) and an
// engine (Ollama when reachable, else Claude Code when ANTHROPIC_API_KEY is set).
// What is stand-in: the Tauri side. Playwright runs the page in Chromium; `window.__TARRY_NATIVE__`
// (src/native/bridge.ts) routes the sidecar, keychain-ish key custody, notifications, downloads to this
// Node process, which spawns the real runtime binary exactly like Rust does (config on stdin, NDJSON out).
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decryptBytes, encryptBytes, keyFromBase64Url } from '@tarry/relay/crypto';
import { signRelayToken } from '@tarry/relay/token';
import { generateKeyPair } from '@tarry/shared';
import { createServer } from 'vite';
import { launch } from './browser.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const out = process.argv[2] ?? join(root, '..', '..', 'docs', 'notes');
mkdirSync(out, { recursive: true });

const SUPA = process.env.E2E_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const MAIL = process.env.E2E_MAIL_URL ?? 'http://127.0.0.1:54324';
const REMOTE = process.env.E2E_REMOTE === '1';
const isLocal = /^http:\/\/(127\.0\.0\.1|localhost):/.test(SUPA);
if (!isLocal && !REMOTE) throw new Error('refusing to run e2e against a non-local Supabase (set E2E_REMOTE=1 to allow it)');
if (REMOTE && isLocal) throw new Error('E2E_REMOTE=1 needs E2E_SUPABASE_URL');
if (REMOTE) for (const k of ['E2E_ANON_KEY', 'E2E_SERVICE_ROLE_KEY', 'E2E_RELAY_URL']) if (!process.env[k]) throw new Error(`E2E_REMOTE=1 needs ${k}`);

// ---- environment -----------------------------------------------------------------------------
if (!existsSync(join(root, '.env.local'))) execSync('node scripts/dev-env.mjs', { cwd: root, stdio: 'inherit' });
const statusEnv = REMOTE
  ? { ANON_KEY: process.env.E2E_ANON_KEY, SERVICE_ROLE_KEY: process.env.E2E_SERVICE_ROLE_KEY }
  : Object.fromEntries(
  execSync('supabase status -o env', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    .split('\n')
    .map((l) => /^([A-Z0-9_]+)="?(.*?)"?$/.exec(l.trim()))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
// The app must talk to the Supabase this script was pointed at (and checked above), whatever apps/pc/.env.local
// or the shell says: variables already in the environment win over .env files in Vite.
process.env.VITE_SUPABASE_URL = SUPA;
process.env.VITE_SUPABASE_ANON_KEY = statusEnv.ANON_KEY;
const SERVICE = statusEnv.SERVICE_ROLE_KEY;
const triple = /host:\s*(\S+)/.exec(execSync('rustc -vV', { encoding: 'utf8' }))[1];
const RUNTIME_BIN = process.env.E2E_RUNTIME_BIN ?? join(root, 'src-tauri', 'binaries', `tarry-runtime-${triple}`);
if (!existsSync(RUNTIME_BIN)) throw new Error(`runtime binary missing: ${RUNTIME_BIN} (pnpm --filter @tarry/pc sidecar)`);

const ollamaUp = await fetch('http://127.0.0.1:11434/api/tags').then((r) => (r.ok ? r.json() : null)).catch(() => null);
// `ollama list` can show models whose blobs are gone: only use one that really answers
async function workingOllamaModel() {
  const names = process.env.E2E_OLLAMA_MODEL ? [process.env.E2E_OLLAMA_MODEL] : (ollamaUp?.models ?? []).map((m) => m.name).sort((a, b) => a.length - b.length);
  for (const name of names) {
    const r = await fetch('http://127.0.0.1:11434/api/chat', {
      method: 'POST',
      body: JSON.stringify({ model: name, messages: [{ role: 'user', content: 'hi' }], stream: false, options: { num_predict: 4 } }),
      signal: AbortSignal.timeout(120_000),
    }).catch(() => null);
    if (r?.ok) return name;
  }
  return undefined;
}
const OLLAMA_MODEL = ollamaUp ? await workingOllamaModel() : undefined;
const ENGINE = OLLAMA_MODEL ? 'ollama' : process.env.ANTHROPIC_API_KEY ? 'claude-code' : null;
if (!ENGINE) console.warn('no engine available (Ollama down and no ANTHROPIC_API_KEY): the chat step cannot run');
if (OLLAMA_MODEL) process.env.VITE_TARRY_OLLAMA_MODEL = OLLAMA_MODEL;
process.env.VITE_TARRY_MOCK = '';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Over the internet a connection is sometimes dropped before any response: retry those (never an HTTP error).
if (REMOTE) {
  const plainFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await plainFetch(input, init);
      } catch (e) {
        // a request that never reached the server can be repeated; anything else only when it is a read
        const code = e?.cause?.code ?? '';
        const neverSent = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(code);
        const isRead = (init?.method ?? 'GET') === 'GET';
        if (attempt >= 3 || init?.signal?.aborted || !(neverSent || isRead)) throw new Error(`${init?.method ?? 'GET'} ${String(input).split('?')[0]} -> ${code || (e?.cause?.message ?? e.message)}`);
        await sleep(1000 * (attempt + 1));
      }
    }
  };
}

// ---- the "Tauri side" in Node ------------------------------------------------------------------
const keyPair = generateKeyPair();
class RuntimeHost {
  proc = null;
  ready = null;
  revoked = null;
  state = 'stopped';
  emit = () => {};
  logs = [];
  start(config) {
    if (this.proc) throw new Error('runtime is already running');
    this.ready = null;
    this.revoked = null;
    this.state = 'starting';
    const proc = spawn(RUNTIME_BIN, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc;
    // Rust injects the keychain secrets into the config; there are none for Ollama
    proc.stdin.write(`${JSON.stringify({ ...config, devicePublicKey: keyPair.publicKey })}\n`);
    let buf = '';
    proc.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const status = JSON.parse(line);
          if (status.type === 'ready') {
            this.ready = status;
            this.state = 'ready';
          }
          if (status.type === 'revoked') this.revoked = status;
          this.emit({ kind: 'status', status });
        } catch {
          this.emit({ kind: 'log', stream: 'stdout', line });
        }
      }
    });
    proc.stderr.on('data', (d) => {
      for (const l of d.toString().split('\n')) if (l.trim()) {
        this.logs.push(l);
        this.emit({ kind: 'log', stream: 'stderr', line: l });
      }
    });
    proc.on('exit', (code) => {
      this.proc = null;
      this.state = code === 0 || code === 3 ? 'stopped' : 'error';
      this.emit({ kind: 'exit', code, expected: this.expected ?? false });
      this.expected = false;
    });
  }
  expected = false;
  stop() {
    if (!this.proc) return;
    this.expected = true;
    this.proc.kill('SIGTERM');
  }
  snapshot() {
    return { state: this.state, running: !!this.proc, lastStatus: null, ready: this.ready, revoked: this.revoked };
  }
}
const host = new RuntimeHost();
const notifications = [];
const downloads = [];
const opened = [];

// ---- Supabase helpers (service role = test setup only) ----------------------------------------
const admin = async (path, init = {}) => {
  const res = await fetch(`${SUPA}${path}`, {
    ...init,
    headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json', prefer: 'return=representation', ...(init.headers ?? {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
};

async function confirmationFor(email, password) {
  if (REMOTE) {
    // the mail went out through the real SMTP provider: ask the admin API for a fresh code instead
    const link = await admin('/auth/v1/admin/generate_link', { method: 'POST', body: JSON.stringify({ type: 'signup', email, password }) });
    const otp = link.email_otp ?? link.properties?.email_otp ?? '';
    return { subject: 'code from the admin API', text: `Enter the code: ${otp}`, html: '' };
  }
  for (let i = 0; i < 40; i++) {
    const list = await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`).then((r) => r.json());
    const m = list.messages?.[0];
    if (m) {
      const full = await fetch(`${MAIL}/api/v1/message/${m.ID}`).then((r) => r.json());
      return { subject: full.Subject, text: full.Text ?? '', html: full.HTML ?? '' };
    }
    await sleep(500);
  }
  throw new Error(`no mail for ${email}`);
}

// ---- local file relay (wrangler dev, local R2 + Durable Object emulation) ------------------------
const RELAY_PORT = Number(process.env.E2E_RELAY_PORT ?? 8799);
const RELAY_SECRET = 'e2e-relay-secret-at-least-32-bytes-long-0123456789';
const RELAY = REMOTE ? process.env.E2E_RELAY_URL.replace(/\/$/, '') : `http://127.0.0.1:${RELAY_PORT}`;
let relayProc = null;
async function startRelay() {
  if (process.env.E2E_SKIP_RELAY === '1') return false;
  if (REMOTE) return fetch(`${RELAY}/health`).then((r) => r.ok).catch(() => false);
  const persist = mkdtempSync(join(tmpdir(), 'tarry-relay-e2e-'));
  relayProc = spawn(
    'pnpm',
    ['exec', 'wrangler', 'dev', '--port', String(RELAY_PORT), '--ip', '127.0.0.1', '--local', '--persist-to', persist, '--var', `RELAY_HMAC_SECRET:${RELAY_SECRET}`, '--var', `SUPABASE_URL:${SUPA}`, '--var', `SUPABASE_SERVICE_ROLE_KEY:${SERVICE}`],
    { cwd: join(root, '..', 'relay'), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } },
  );
  const tail = [];
  relayProc.stdout.on('data', (d) => tail.push(d.toString()));
  relayProc.stderr.on('data', (d) => tail.push(d.toString()));
  for (let i = 0; i < 120; i++) {
    const ok = await fetch(`${RELAY}/health`).then((r) => r.ok).catch(() => false);
    if (ok) return true;
    await sleep(500);
  }
  console.warn('relay did not start:', tail.join('').slice(-500));
  return false;
}
const relayUp = await startRelay();
if (relayUp) process.env.VITE_RELAY_URL = RELAY;
else console.warn('file relay unavailable: the file checks cannot run');

// ---- app ---------------------------------------------------------------------------------------
const server = await createServer({ root, server: { port: 1420, strictPort: false, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const base = `http://127.0.0.1:${server.config.server.port}`;
const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, locale: 'ko-KR', colorScheme: 'light' });
const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[console.error]', m.text().slice(0, 300));
});

let relayUserId = null;
// the edge function `relay-token` is not served by the local stack: mint the same token locally
if (!REMOTE) await ctx.route('**/functions/v1/relay-token', async (route) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  const body = JSON.parse(route.request().postData() ?? '{}');
  const exp = Math.floor(Date.now() / 1000) + 600;
  const token = await signRelayToken({ user_id: relayUserId, device_id: body.device_id, exp }, RELAY_SECRET);
  return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ token, expires_at: new Date(exp * 1000).toISOString() }) });
});

await page.exposeFunction('__tarryHost', async (op, arg) => {
  switch (op) {
    case 'start':
      host.start(arg);
      return null;
    case 'stop':
      host.stop();
      return null;
    case 'status':
      return host.snapshot();
    case 'detect':
      return [
        { id: 'claude-code', installed: !!process.env.ANTHROPIC_API_KEY, path: null, version: null, reachable: null },
        { id: 'codex', installed: false, path: null, version: null, reachable: null },
        { id: 'ollama', installed: !!ollamaUp, path: '/usr/local/bin/ollama', version: ollamaUp ? 'local' : null, reachable: !!ollamaUp },
      ];
    case 'keys':
      return keyPair;
    case 'notify':
      notifications.push(arg);
      return null;
    case 'download':
      downloads.push(arg);
      return null;
    case 'open':
      opened.push(arg);
      return null;
    default:
      throw new Error(`unknown op ${op}`);
  }
});
host.emit = (e) => void page.evaluate((ev) => window.__tarryEmit?.(ev), e).catch(() => {});

await page.addInitScript(() => {
  const listeners = new Set();
  window.__tarryEmit = (e) => listeners.forEach((l) => l(e));
  const call = (op, arg) => window.__tarryHost(op, arg);
  window.__TARRY_NATIVE__ = {
    runtimeStart: (cfg) => call('start', cfg),
    runtimeStop: () => call('stop'),
    runtimeRestart: async (cfg) => {
      await call('stop');
      await new Promise((r) => setTimeout(r, 600));
      await call('start', cfg);
    },
    runtimeStatus: () => call('status'),
    onRuntimeEvent: async (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    detectEngines: () => call('detect'),
    devicePublicKey: async () => (await call('keys')).publicKey,
    deviceSecretKey: async () => (await call('keys')).secretKey,
    deviceImportKey: async () => (await call('keys')).publicKey,
    notify: (title, body) => call('notify', { title, body }),
    saveDownload: async (fileName, bytes) => {
      await call('download', { fileName, size: bytes.length });
      return `~/Downloads/Tarry/${fileName}`;
    },
    openExternal: (url) => call('open', url),
  };
});

const shot = async (name) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `pc-e2e-${name}.png`) });
  console.log(`saved pc-e2e-${name}.png`);
};

let cleanupEmail = null;
async function run() {
  // a deployed project really sends the mail: use the provider's accept-everything test inbox
  const email = REMOTE ? `delivered+e2e-${Date.now()}@resend.dev` : `e2e-${Date.now()}@example.test`;
  cleanupEmail = email;
  const password = 'Passw0rd!e2e-test';

  // 1. sign up + confirm from the local inbox -------------------------------------------------
  await page.goto(`${base}/auth`);
  await page.getByText('회원가입').first().click();
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill(password);
  await page.getByRole('button', { name: '가입하기' }).click();
  await page.getByLabel('인증 코드').waitFor({ timeout: 15000 });
  await shot('1-signup-code');
  const mail = await confirmationFor(email, password);
  const code = /enter the code:\s*(\d{6})/i.exec(mail.text)?.[1] ?? /\b(\d{6})\b/.exec(mail.text)?.[1];
  check(REMOTE ? 'a 6-digit confirmation code exists for the new account' : 'sign-up confirmation mail with a 6-digit code arrives in the local inbox', !!code, mail.subject);
  await page.getByLabel('인증 코드').fill(code);
  await page.getByRole('button', { name: '코드 확인' }).click();
  await page.getByText('이 PC를 Core Device로 등록').or(page.getByText('시작하기')).first().waitFor({ timeout: 20000 });
  check('signed in with the emailed code (account confirmed)', true);

  // 2. Core onboarding --------------------------------------------------------------------------
  await page.getByRole('button', { name: '시작하기' }).click();
  await page.getByRole('button', { name: '이 PC를 Core로 등록' }).click();
  await page.getByText('쓸 AI 도구를 골라요').waitFor({ timeout: 20000 });
  check('register_device RPC accepted the key from the native side', true);
  const dev = await admin(`/rest/v1/devices?select=id,is_core,public_key,type&public_key=eq.${encodeURIComponent(keyPair.publicKey)}`);
  check('devices row holds the native public key', dev.length === 1 && dev[0].is_core === true, dev[0]?.id);
  await page.waitForTimeout(800);
  await shot('2-engines');
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await page.getByText('복구 키를 보관해 주세요').waitFor();
  const words = await page.locator('.recovery-word .mono').allTextContents();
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
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await page.getByText('모바일 앱을 연결해요').waitFor();

  // 3. pairing QR ---------------------------------------------------------------------------------
  await page.getByTestId('pairing-code').filter({ hasText: /\d{3}\s+\d{3}/ }).waitFor({ timeout: 15000 });
  const pairText = (await page.getByTestId('pairing-code').textContent()).replace(/\s/g, '');
  check('pairing code is 6 digits', /^\d{6}$/.test(pairText), pairText);
  const row = await admin(`/rest/v1/pairing_codes?select=code,used_at&code=eq.${pairText}`);
  check('pairing code exists in pairing_codes (create_pairing_code RPC)', row.length === 1);
  await shot('3-pairing');

  // a second device (the phone) claims the code shown on this screen, the way the mobile app does
  const user = (await admin(`/rest/v1/profiles?select=id&email=eq.${encodeURIComponent(email)}`))[0];
  const login = await fetch(`${SUPA}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: statusEnv.ANON_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  }).then((r) => r.json());
  const asUser = { apikey: statusEnv.ANON_KEY, authorization: `Bearer ${login.access_token}`, 'content-type': 'application/json' };
  const phoneKey = generateKeyPair();
  const claim = { device_name: 'e2e 폰', device_type: 'mobile', platform: 'ios', public_key: phoneKey.publicKey };
  // the `pair-device` function is not served by the local stack: there the RPC behind it is called directly
  const phone = REMOTE
    ? await fetch(`${SUPA}/functions/v1/pair-device`, { method: 'POST', headers: asUser, body: JSON.stringify({ code: pairText, ...claim }) }).then((r) => r.json()).then((b) => b.device ?? b)
    : await fetch(`${SUPA}/rest/v1/rpc/claim_pairing_code`, { method: 'POST', headers: asUser, body: JSON.stringify({ p_code: pairText, p_device_name: claim.device_name, p_device_type: claim.device_type, p_platform: claim.platform, p_public_key: claim.public_key }) }).then((r) => r.json());
  check(`second device paired with the code on screen${REMOTE ? ' (deployed pair-device function)' : ''}`, !!phone?.id, phone?.id ?? JSON.stringify(phone).slice(0, 160));

  // 4. runtime sidecar ------------------------------------------------------------------------------
  await page.getByRole('button', { name: '설정 마치기' }).click();
  await page.waitForURL(/\/chat/, { timeout: 20000 });
  for (let i = 0; i < 60 && host.state !== 'ready'; i++) await sleep(500);
  check('runtime sidecar reached ready', host.state === 'ready', host.ready ? `port ${host.ready.port}` : host.logs.slice(-3).join(' | '));
  await page.waitForFunction(() => document.querySelector('.core-badge')?.getAttribute('data-status') === 'online', null, { timeout: 30000 }).catch(() => {});
  check('Core badge shows online', (await page.locator('.core-badge').getAttribute('data-status')) === 'online');
  await shot('4-core-online');

  // 5. chat with a real engine ----------------------------------------------------------------------
  if (!ENGINE) check('an engine is available for the chat step', false, 'Ollama is down and ANTHROPIC_API_KEY is not set');
  if (ENGINE) {
    if (ENGINE === 'ollama') {
      // the picker lists what the runtime detected
      await page.waitForFunction(() => !!document.querySelector('select[aria-label="엔진 선택"] option[value="ollama"]'), null, { timeout: 30000 }).catch(() => {});
    }
    await page.getByLabel('메시지 입력').fill('안녕! 한 문장으로 짧게 인사해 줘.');
    await page.getByRole('button', { name: '보내기' }).click();
    await page.locator('.msg-agent').first().waitFor({ timeout: 120000 }).catch(() => {});
    await shot('5-chat-streaming');
    const done = await page
      .locator('.msg-agent[data-status="complete"]')
      .first()
      .waitFor({ timeout: 240000 })
      .then(() => true)
      .catch(() => false);
    const reply = (await page.locator('.msg-agent .bubble-agent').first().textContent().catch(() => '')) ?? '';
    check(`chat reply streamed from ${ENGINE}${OLLAMA_MODEL ? ` (${OLLAMA_MODEL})` : ''}`, done && reply.trim().length > 0, reply.trim().slice(0, 60));
    await shot('6-chat-reply');
    const jobs = await admin(`/rest/v1/agent_jobs?select=status,kind,signature,engine&user_id=eq.${user.id}&order=created_at.desc&limit=1`);
    check('agent job was signed, claimed and finished by the runtime', jobs[0]?.status === 'done' && !!jobs[0]?.signature, JSON.stringify(jobs[0]));
  }

  // 6. A2UI surface + ConfirmAction (inserted as the runtime would persist them) ----------------------
  const conv = (await admin(`/rest/v1/conversations?select=id&user_id=eq.${user.id}&order=created_at.asc&limit=1`))[0];
  const todo = (await admin('/rest/v1/todos', { method: 'POST', body: JSON.stringify({ user_id: user.id, title: 'e2e 보고서 쓰기' }) }))[0];
  const msg = (
    await admin('/rest/v1/messages', {
      method: 'POST',
      body: JSON.stringify({ user_id: user.id, conversation_id: conv.id, role: 'agent', content: '할 일 카드와 승인 카드를 보여드려요.', status: 'complete', run_id: 'e2e-run', surface_ids: ['e2e-s1'] }),
    })
  )[0];
  const V = 'v0.9.1';
  await admin('/rest/v1/ui_surfaces', {
    method: 'POST',
    body: JSON.stringify({
      user_id: user.id,
      message_id: msg.id,
      surface_id: 'e2e-s1',
      catalog_id: 'https://tarry.app/catalogs/tarry/v1/catalog.json',
      a2ui_version: V,
      data_model: {},
      operations: [
        { version: V, createSurface: { surfaceId: 'e2e-s1', catalogId: 'https://tarry.app/catalogs/tarry/v1/catalog.json' } },
        {
          version: V,
          updateComponents: {
            surfaceId: 'e2e-s1',
            components: [
              { id: 'root', component: 'Column', children: ['todo', 'confirm'], gap: 'md' },
              { id: 'todo', component: 'TodoCard', todoId: todo.id },
              { id: 'confirm', component: 'ConfirmAction', title: '파일을 지울까요?', description: '되돌릴 수 없어요', risk: 'high', confirm: '지우기', cancel: '취소' },
            ],
          },
        },
      ],
    }),
  });
  await page.getByText('파일을 지울까요?').waitFor({ timeout: 30000 });
  check('A2UI surface from ui_surfaces renders (TodoCard + ConfirmAction)', true);
  check('TodoCard reads the live todo row by id', await page.getByText('e2e 보고서 쓰기').first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await shot('7-a2ui');
  await page.getByRole('button', { name: '지우기', exact: true }).click();
  let action = null;
  for (let i = 0; i < 20 && !action; i++) {
    await sleep(500);
    const jobs = await admin(`/rest/v1/agent_jobs?select=id,kind,payload,status,signature&kind=eq.chat&user_id=eq.${user.id}&order=created_at.desc&limit=5`);
    action = jobs.find((j) => j.payload?.action?.event?.name === 'confirm.approve' || j.payload?.action === 'confirm.approve' || JSON.stringify(j.payload).includes('confirm.approve'));
  }
  check('ConfirmAction approve became a signed agent job', !!action?.signature, action ? JSON.stringify(action.payload).slice(0, 120) : '');
  await shot('8-a2ui-approved');

  // 6b. files through the relay -------------------------------------------------------------------------
  if (!relayUp && process.env.E2E_SKIP_RELAY !== '1') check('file relay is reachable', false, RELAY);
  if (relayUp) {
    relayUserId = user.id;
    const pcDevice = (await admin(`/rest/v1/devices?select=id&user_id=eq.${user.id}&type=eq.pc&revoked_at=is.null`))[0];
    const tokenFor = async (deviceId) => {
      if (!REMOTE) return signRelayToken({ user_id: user.id, device_id: deviceId, exp: Math.floor(Date.now() / 1000) + 600 }, RELAY_SECRET);
      const res = await fetch(`${SUPA}/functions/v1/relay-token`, { method: 'POST', headers: { apikey: statusEnv.ANON_KEY, authorization: `Bearer ${login.access_token}`, 'content-type': 'application/json' }, body: JSON.stringify({ device_id: deviceId }) });
      const body = await res.json();
      if (!res.ok || !body.token) throw new Error(`relay-token -> ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
      return body.token;
    };
    if (REMOTE) check('deployed relay-token function issues a token for the paired device', !!(await tokenFor(phone.id)));

    // (a) PC -> phone: attach in the composer, the blob on the relay must be AES-GCM ciphertext
    const plain = Buffer.from('안녕, e2e 파일이에요 '.repeat(20));
    await page.locator('[data-testid="attach-input"]').setInputFiles({ name: 'e2e-note.txt', mimeType: 'text/plain', buffer: plain });
    await page.getByLabel('메시지 입력').fill('파일 첨부 테스트');
    await page.getByRole('button', { name: '보내기' }).click();
    let transfer = null;
    for (let i = 0; i < 80 && !transfer; i++) {
      await sleep(500);
      transfer = (await admin(`/rest/v1/file_transfers?select=*&file_name=eq.e2e-note.txt&user_id=eq.${user.id}&order=created_at.desc&limit=1`))[0]; // this run's user: the local DB keeps earlier runs
    }
    check('attachment uploaded to the relay and mirrored to file_transfers', !!transfer, transfer?.id);
    if (transfer) {
      const raw = await fetch(`${RELAY}/files/${transfer.id}`, { headers: { authorization: `Bearer ${await tokenFor(phone.id)}` } });
      const blob = new Uint8Array(await raw.arrayBuffer());
      check('relay holds ciphertext (TRY1 AES-GCM), not the file', raw.ok && Buffer.from(blob.subarray(0, 4)).toString() === 'TRY1' && !Buffer.from(blob).includes(plain.subarray(0, 12)), `${blob.length} bytes`);
      const me = await fetch(`${SUPA}/auth/v1/user`, { headers: { apikey: statusEnv.ANON_KEY, authorization: `Bearer ${login.access_token}` } }).then((r) => r.json());
      const fileKey = keyFromBase64Url(me.user_metadata.file_key);
      const opened = Buffer.from(await decryptBytes(fileKey, blob));
      check('the account file key decrypts it on the other device', opened.equals(plain));
      await fetch(`${RELAY}/files/${transfer.id}/ack`, { method: 'POST', headers: { authorization: `Bearer ${await tokenFor(phone.id)}` } });

      // (b) phone -> PC: the PC downloads on its own, saves to Downloads/Tarry, then acks
      const incoming = Buffer.from('폰에서 보낸 파일 '.repeat(30));
      const cipher = await encryptBytes(fileKey, incoming);
      const up = await fetch(`${RELAY}/files`, {
        method: 'POST',
        headers: { authorization: `Bearer ${await tokenFor(phone.id)}`, 'content-type': 'application/octet-stream', 'x-tarry-file-name': encodeURIComponent('from-phone.txt'), 'x-tarry-mime-type': 'text/plain' },
        body: cipher,
      });
      const upInfo = await up.json();
      check('phone upload accepted by the relay', up.ok && !!upInfo.id, upInfo.id);
      for (let i = 0; i < 90 && !downloads.some((d) => d.fileName === 'from-phone.txt'); i++) await sleep(500);
      const got = downloads.find((d) => d.fileName === 'from-phone.txt');
      check('PC auto-downloaded the incoming file (decrypted) to Downloads/Tarry', !!got && got.size === incoming.length, JSON.stringify(got ?? null));
      let acked = null;
      for (let i = 0; i < 40 && !acked?.acked_device_ids?.includes(pcDevice.id); i++) {
        await sleep(500);
        acked = (await admin(`/rest/v1/file_transfers?select=acked_device_ids&id=eq.${upInfo.id}`))[0];
      }
      check('PC acknowledged the transfer after saving it', !!acked?.acked_device_ids?.includes(pcDevice.id));
      await fetch(`${RELAY}/files/${upInfo.id}/ack`, { method: 'POST', headers: { authorization: `Bearer ${await tokenFor(phone.id)}` } });
      const gone = await fetch(`${RELAY}/files/${upInfo.id}`, { headers: { authorization: `Bearer ${await tokenFor(phone.id)}` } });
      check('relay deletes the file once every device acked', gone.status === 404 || gone.status === 410, String(gone.status));
      await shot('8b-files');
    }
  }

  // 7. reminder notifications ---------------------------------------------------------------------------
  const n0 = notifications.length;
  const bc = await fetch(`${SUPA}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ topic: `user:${user.id}`, event: 'notification', private: true, payload: { notification_id: crypto.randomUUID(), target_type: 'todo', target_id: todo.id, title: 'e2e 보고서 쓰기', body: '1시간 뒤 마감이에요', fire_at: new Date().toISOString(), offset_min: 60 } }] }),
  });
  const mine = () => notifications.slice(n0).find((n) => n.title.includes('e2e 보고서 쓰기'));
  for (let i = 0; i < 30 && !mine(); i++) await sleep(300);
  check('realtime `notification` broadcast -> OS notification', bc.ok && !!mine(), JSON.stringify(mine() ?? null));

  // catch-up: a reminder that fired 2 h ago while this PC was offline, shown once after a restart
  const due = new Date(Date.now() + 3 * 3_600_000).toISOString();
  const todo2 = (await admin('/rest/v1/todos', { method: 'POST', body: JSON.stringify({ user_id: user.id, title: 'e2e 놓친 알림', due_at: due }) }))[0];
  const rem = (await admin('/rest/v1/reminders', { method: 'POST', body: JSON.stringify({ user_id: user.id, target_type: 'todo', target_id: todo2.id, offset_min: 300 }) }))[0];
  await admin('/rest/v1/notifications', {
    method: 'POST',
    body: JSON.stringify({ user_id: user.id, reminder_id: rem.id, fire_at: new Date(Date.now() - 2 * 3_600_000).toISOString(), sent_at: new Date(Date.now() - 2 * 3_600_000).toISOString() }),
  });
  const before = notifications.length;
  host.stop();
  await sleep(800);
  await page.reload();
  await page.getByLabel('메시지 입력').waitFor({ timeout: 30000 });
  for (let i = 0; i < 40 && notifications.length === before; i++) await sleep(300);
  const missed = notifications.slice(before).filter((n) => n.title.includes('놓친'));
  check('startup catch-up shows the reminder that fired while offline', missed.length === 1, JSON.stringify(missed[0] ?? null));
  const afterFirst = notifications.length;
  await page.reload();
  await page.getByLabel('메시지 입력').waitFor({ timeout: 30000 });
  await sleep(2500);
  check('...and does not repeat it on the next start', notifications.slice(afterFirst).filter((n) => n.title.includes('놓친')).length === 0);
  for (let i = 0; i < 60 && host.state !== 'ready'; i++) await sleep(500);
  check('runtime auto-starts again on the Core PC after a restart', host.state === 'ready');
  await shot('9-after-restart');

  // 8. force release -> runtime `revoked` ---------------------------------------------------------------
  const revokeAt = Date.now();
  const coreRow = (await admin(`/rest/v1/devices?select=id&user_id=eq.${user.id}&is_core=eq.true&revoked_at=is.null`))[0];
  await admin(`/rest/v1/devices?id=eq.${coreRow.id}`, { method: 'PATCH', body: JSON.stringify({ revoked_at: new Date().toISOString(), is_core: false }) });
  for (let i = 0; i < 90 && !host.revoked; i++) await sleep(500);
  check('runtime reports `revoked` after the Core was released elsewhere', !!host.revoked, `${Math.round((Date.now() - revokeAt) / 1000)}s`);
  await page.waitForTimeout(1500);
  await shot('10-revoked');
}

try {
  await run();
} catch (e) {
  check('e2e run completed', false, e instanceof Error ? e.message : String(e));
  await page.screenshot({ path: join(out, 'pc-e2e-failure.png') }).catch(() => {});
} finally {
  check('no uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  host.stop();
  if (REMOTE && cleanupEmail) {
    // never leave an account with a known password on a deployed project without saying so
    try {
      const rows = await admin(`/rest/v1/profiles?select=id&email=eq.${encodeURIComponent(cleanupEmail)}`);
      for (const r of rows) await admin(`/auth/v1/admin/users/${r.id}`, { method: 'DELETE' });
      const left = await admin(`/rest/v1/profiles?select=id&email=eq.${encodeURIComponent(cleanupEmail)}`);
      check('test account deleted from the deployed project', left.length === 0, `${rows.length} found, ${left.length} left`);
    } catch (e) {
      check('test account deleted from the deployed project', false, `${cleanupEmail}: ${e instanceof Error ? e.message : e}`);
    }
  }
  relayProc?.kill('SIGTERM');
  await browser.close();
  await server.close();
  writeFileSync(join(out, 'pc-e2e-results.json'), JSON.stringify({ engine: ENGINE, model: OLLAMA_MODEL, results }, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { EventHub, RunEmitter, StateEmitter } from '../src/agui/hub.js';
import { ControlCommandSchema, LocalHttpServer, tokenMatches, type ControlCommand } from '../src/http/server.js';
import { nullLogger } from '../src/log.js';
import { MemoryStatusEmitter } from '../src/status.js';
import { SharedStateManager } from '../src/state.js';

const TOKEN = 'launch-token-0123456789';
let srv: LocalHttpServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

async function start(control: (c: ControlCommand) => Promise<Record<string, unknown>> = async () => ({})) {
  const hub = new EventHub(null, nullLogger);
  const state = new StateEmitter(hub);
  const mgr = new SharedStateManager(state, new MemoryStatusEmitter());
  mgr.update({ coreOnline: true, engine: 'ollama' });
  mgr.snapshot();
  srv = new LocalHttpServer({ token: TOKEN, hub, state, log: nullLogger, health: () => ({ version: 't' }), control });
  const port = await srv.listen(0);
  return { hub, state, port, base: `http://127.0.0.1:${port}` };
}

/** Raw request so we can set an arbitrary Host header. */
function raw(port: number, path: string, headers: Record<string, string>) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function readSse(url: string, init: RequestInit, until: (text: string) => boolean, ms = 2000) {
  const ac = new AbortController();
  const res = await fetch(url, { ...init, signal: ac.signal });
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let text = '';
  const deadline = Date.now() + ms;
  while (!until(text) && Date.now() < deadline) {
    const r = await Promise.race([reader.read(), new Promise<null>((r) => setTimeout(() => r(null), 100))]);
    if (r && !r.done) text += dec.decode(r.value);
  }
  ac.abort();
  return { res, text };
}

describe('LocalHttpServer', () => {
  it('serves /health without a token (no secrets in it)', async () => {
    const { base } = await start();
    const r = await fetch(`${base}/health`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, version: 't' });
  });

  it('rejects non-loopback Host headers (DNS rebinding)', async () => {
    const { port } = await start();
    expect((await raw(port, '/health', { host: 'evil.example.com' })).status).toBe(403);
    expect((await raw(port, '/health', { host: `localhost:${port}` })).status).toBe(200);
  });

  it('requires the bearer token for /events and /control', async () => {
    const { base } = await start();
    expect((await fetch(`${base}/events`)).status).toBe(401);
    expect((await fetch(`${base}/events`, { headers: { authorization: 'Bearer nope' } })).status).toBe(401);
    expect((await fetch(`${base}/control`, { method: 'POST', body: '{}' })).status).toBe(401);
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(tokenMatches(TOKEN, 'x')).toBe(false);
    expect(tokenMatches(TOKEN, null)).toBe(false);
  });

  it('streams AG-UI envelopes over SSE: state replay first, then live events', async () => {
    const { base, hub } = await start();
    const emitter = new RunEmitter(hub, { runId: 'run-9', threadId: 't', messageId: 'm' });
    let emitted = false;
    const { res, text } = await readSse(`${base}/events?token=${TOKEN}`, {}, (t) => {
      if (!emitted && t.includes('STATE_SNAPSHOT')) {
        emitted = true; // the client is registered once it has received the replay
        emitter.runStarted();
        emitter.appendText('안녕');
      }
      return t.includes('TEXT_MESSAGE_CONTENT');
    });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const envs = text
      .split('\n\n')
      .map((b) => b.split('\n').find((l) => l.startsWith('data: ')))
      .filter((l): l is string => Boolean(l))
      .map((l) => JSON.parse(l.slice(6)));
    expect(envs[0].event.type).toBe('STATE_SNAPSHOT');
    expect(envs[0].event.snapshot).toMatchObject({ coreOnline: true, engine: 'ollama' });
    expect(envs[0].seq).toBe(0);
    const live = envs.filter((e) => e.runId === 'run-9');
    expect(live.map((e) => e.event.type)).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT']);
    expect(live.map((e) => e.seq)).toEqual([0, 1, 2]);
  });

  it('accepts the bearer in the Authorization header too', async () => {
    const { base } = await start();
    const { res } = await readSse(`${base}/events`, { headers: { authorization: `Bearer ${TOKEN}` } }, () => true);
    expect(res.status).toBe(200);
  });

  it('only talks to allow-listed browser origins', async () => {
    const { base } = await start();
    const evil = await fetch(`${base}/events?token=${TOKEN}`, { headers: { origin: 'https://evil.example' } });
    expect(evil.status).toBe(403);
    const tauri = await fetch(`${base}/control`, { method: 'OPTIONS', headers: { origin: 'tauri://localhost' } });
    expect(tauri.status).toBe(204);
    expect(tauri.headers.get('access-control-allow-origin')).toBe('tauri://localhost');
    const evilPreflight = await fetch(`${base}/control`, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
    expect(evilPreflight.status).toBe(403);
  });

  it('POST /control validates and dispatches commands', async () => {
    const seen: ControlCommand[] = [];
    const { base } = await start(async (c) => {
      seen.push(c);
      if (c.action === 'reload_config') throw new Error('설정이 올바르지 않아요');
      return { engine: 'codex' };
    });
    const post = (body: unknown) =>
      fetch(`${base}/control`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });

    const ok = await post({ action: 'switch_engine', engine: 'codex' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, engine: 'codex' });
    expect(seen).toEqual([{ action: 'switch_engine', engine: 'codex' }]);

    expect((await post({ action: 'switch_engine', engine: 'gpt-9' })).status).toBe(400);
    expect((await post({ action: 'rm' })).status).toBe(400);
    const bad = await post({ action: 'reload_config' });
    expect(bad.status).toBe(422);
    expect(await bad.json()).toMatchObject({ ok: false, error: '설정이 올바르지 않아요' });
    expect((await fetch(`${base}/control`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: '{oops' })).status).toBe(400);
  });
});

describe('ControlCommandSchema: catalog commands', () => {
  const ok: unknown[] = [
    { action: 'catalog_get' },
    { action: 'skill_install', source: 'owner/repo' },
    { action: 'skill_install', source: '/tmp/skill', replace: true },
    { action: 'skill_remove', name: 'my-skill' },
    { action: 'mcp_add', name: 'git', server: { type: 'stdio', command: 'uvx', args: ['mcp-git'], env: { TOKEN: 'x' } } },
    { action: 'mcp_add', name: 'web', server: { type: 'http', url: 'https://a.example/mcp', headers: { Authorization: 'Bearer x' } }, replace: true },
    { action: 'mcp_remove', name: 'git' },
    { action: 'catalog_set_enabled', kind: 'skill', name: 'a', enabled: false },
    { action: 'catalog_set_enabled', kind: 'mcp', name: 'a', enabled: true },
    { action: 'catalog_import', kind: 'mcp', name: 'a' },
    { action: 'reload_config', config: { workspaces: [], engines: { allowWrites: false } } },
  ];
  it.each(ok.map((c) => [(c as { action: string }).action, c]))('accepts %s', (_n, c) => {
    expect(ControlCommandSchema.safeParse(c).success).toBe(true);
  });

  it('rejects catalog_set_enabled without enabled', () => {
    expect(ControlCommandSchema.safeParse({ action: 'catalog_set_enabled', kind: 'skill', name: 'a' }).success).toBe(false);
  });
  it('rejects a bad kind, a missing name and an unknown server type', () => {
    expect(ControlCommandSchema.safeParse({ action: 'catalog_import', kind: 'tool', name: 'a' }).success).toBe(false);
    expect(ControlCommandSchema.safeParse({ action: 'skill_remove' }).success).toBe(false);
    expect(ControlCommandSchema.safeParse({ action: 'mcp_add', name: 'a', server: { type: 'ws', url: 'x' } }).success).toBe(false);
  });
  // Header and env key names may appear in the error path; their values must not.
  it('does not echo a wrong-typed header value from a rejected mcp_add body', async () => {
    const { base } = await start();
    const r = await fetch(`${base}/control`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'mcp_add', name: 'a', server: { type: 'http', url: 'https://a.example', headers: { Authorization: 5 } } }),
    });
    expect(r.status).toBe(400);
    const text = await r.text();
    expect(text).not.toContain('Bearer');
    expect(text).not.toMatch(/\b5\b/);
  });
  it('does not echo secrets from a rejected mcp_add body', async () => {
    const { base } = await start();
    const r = await fetch(`${base}/control`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'mcp_add', name: 'a', server: { type: 'http', url: 5, headers: { Authorization: 'Bearer SECRET-VALUE' } } }),
    });
    expect(r.status).toBe(400);
    expect(await r.text()).not.toContain('SECRET-VALUE');
  });
});

/**
 * Integration test against the LOCAL Supabase stack (skipped automatically when it is not reachable).
 * Credentials: TARRY_TEST_SUPABASE_URL / _ANON_KEY / _SERVICE_ROLE_KEY, or `supabase status -o env`.
 * It creates a throw-away user + device and deletes the user afterwards.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { generateKeyPair, parseAguiPayload, signJob, userChannel, AGUI_BROADCAST_EVENT, type AguiBroadcastPayload, type Database, type KeyPair } from '@tarry/shared';
import { TARRY_CATALOG_ID } from '@tarry/a2ui';
import type { Catalog } from '../src/catalog/registry.js';
import { EngineManager } from '../src/engines/manager.js';
import type { AdapterInput, AdapterSink, EngineAdapter } from '../src/engines/types.js';
import { nullLogger } from '../src/log.js';
import { parseConfig } from '../src/config.js';
import { Runtime } from '../src/runtime.js';
import { EXIT, MemoryStatusEmitter } from '../src/status.js';
import { callTool } from '../src/tools/handlers.js';
import { randomUUID } from 'node:crypto';

interface LocalEnv {
  url: string;
  anon: string;
  service: string;
}

function localEnv(): LocalEnv | null {
  const e = process.env;
  if (e.TARRY_TEST_SUPABASE_URL && e.TARRY_TEST_SUPABASE_ANON_KEY && e.TARRY_TEST_SUPABASE_SERVICE_ROLE_KEY) {
    return { url: e.TARRY_TEST_SUPABASE_URL, anon: e.TARRY_TEST_SUPABASE_ANON_KEY, service: e.TARRY_TEST_SUPABASE_SERVICE_ROLE_KEY };
  }
  try {
    const r = spawnSync('supabase', ['status', '-o', 'env'], { cwd: new URL('../../..', import.meta.url).pathname, encoding: 'utf8', timeout: 20_000 });
    if (r.status !== 0) return null;
    const get = (k: string) => new RegExp(`^${k}="?([^"\\n]+)"?$`, 'm').exec(r.stdout)?.[1];
    const url = get('API_URL');
    const anon = get('ANON_KEY');
    const service = get('SERVICE_ROLE_KEY');
    return url && anon && service ? { url, anon, service } : null;
  } catch {
    return null;
  }
}

async function reachable(env: LocalEnv | null): Promise<boolean> {
  if (!env) return false;
  try {
    const r = await fetch(`${env.url}/auth/v1/health`, { headers: { apikey: env.anon }, signal: AbortSignal.timeout(2000) });
    if (!r.ok) return false;
    const admin = createClient(env.url, env.service, { auth: { persistSession: false } });
    const { error } = await admin.from('devices').select('id').limit(1); // schema applied?
    return !error;
  } catch {
    return false;
  }
}

const env = localEnv();
const up = await reachable(env);

/** Scripted engine: streams text, calls two Tarry tools, renders a card. */
class ScriptedEngine implements EngineAdapter {
  readonly name = 'ollama' as const;
  readonly supportsResume = false;
  async detect() {
    return { engine: this.name, installed: true, available: true };
  }
  async run(input: AdapterInput, sink: AdapterSink) {
    const prompt = input.prompt;
    sink.appendText('알겠어요. ');
    if (input.tools && /할 일/.test(prompt)) {
      sink.toolStart('tc1', 'create_todo');
      sink.toolEnd('tc1');
      const r = await callTool(input.tools, 'create_todo', { title: '우유 사기', due_at: '2026-12-06T18:00:00+09:00' });
      sink.toolResult('tc1', r.text);
      await callTool(input.tools, 'render_ui', {
        messages: [
          { version: 'v0.9.1', createSurface: { surfaceId: 'todos', catalogId: TARRY_CATALOG_ID } },
          { version: 'v0.9.1', updateComponents: { surfaceId: 'todos', components: [{ id: 'root', component: 'Text', text: '할 일을 추가했어요' }] } },
        ],
      });
    }
    sink.appendText(`"${prompt.slice(0, 20)}" 처리 완료`);
    return {};
  }
}

describe.skipIf(!up)('runtime against local Supabase', () => {
  const e = env as LocalEnv;
  let admin: SupabaseClient<Database>;
  let user: SupabaseClient<Database>;
  let userId = '';
  let deviceId = '';
  let keys: KeyPair;
  let session: { access_token: string; refresh_token: string };
  const stateDir = mkdtempSync(join(tmpdir(), 'tarry-int-'));
  const email = `runtime-it-${randomUUID().slice(0, 8)}@example.com`;
  const runtimes: Runtime[] = [];

  beforeAll(async () => {
    admin = createClient<Database>(e.url, e.service, { auth: { persistSession: false } });
    const created = await admin.auth.admin.createUser({ email, password: 'Passw0rd!test', email_confirm: true });
    if (created.error) throw created.error;
    userId = created.data.user.id;
    user = createClient<Database>(e.url, e.anon, { auth: { persistSession: false, autoRefreshToken: false } });
    const si = await user.auth.signInWithPassword({ email, password: 'Passw0rd!test' });
    if (si.error || !si.data.session) throw si.error ?? new Error('no session');
    session = { access_token: si.data.session.access_token, refresh_token: si.data.session.refresh_token };
    keys = generateKeyPair();
    const dev = await user.rpc('register_device', { p_device_name: 'IT Mac', p_platform: 'macos', p_public_key: keys.publicKey, p_device_type: 'pc' });
    if (dev.error) throw dev.error;
    deviceId = (dev.data as { id: string }).id;
  });

  afterAll(async () => {
    for (const r of runtimes) await r.stop().catch(() => undefined);
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  async function boot(over: Record<string, unknown> = {}) {
    const status = new MemoryStatusEmitter();
    const exits: number[] = [];
    const config = {
        supabase: { url: e.url, anonKey: e.anon },
        session: { accessToken: session.access_token, refreshToken: session.refresh_token },
        device: { id: deviceId, privateKey: keys.secretKey },
        stateDir,
        heartbeatMs: 300,
        http: { port: 0, mcpPort: 0 },
        ...over,
    };
    const engines = new EngineManager(() => parseConfig(config), nullLogger, [new ScriptedEngine()]);
    const rt = new Runtime({
      config,
      status,
      log: nullLogger,
      onExit: (c) => void exits.push(c),
      engines,
    });
    runtimes.push(rt);
    const ok = await rt.start();
    const ready = status.lines.find((l) => l.type === 'ready') as Extract<(typeof status.lines)[number], { type: 'ready' }> | undefined;
    return { rt, ok, status, exits, ready };
  }

  async function submitJob(o: { prompt?: string; conversationId: string; kind?: string; payload?: unknown; tamper?: boolean; createdAt?: string }) {
    const kind = o.kind ?? 'chat';
    const payload = o.payload ?? { prompt: o.prompt, engine: 'ollama' };
    const msg = await user
      .from('messages')
      .insert({ user_id: userId, conversation_id: o.conversationId, role: 'user', content: o.prompt ?? '', device_id: deviceId })
      .select('id')
      .single();
    if (msg.error) throw msg.error;
    const id = randomUUID();
    const signature = signJob({ id, message_id: msg.data.id, kind, payload }, keys.secretKey);
    const ins = await user.from('agent_jobs').insert({
      id,
      user_id: userId,
      message_id: msg.data.id,
      conversation_id: o.conversationId,
      requested_by_device_id: deviceId,
      kind,
      payload: payload as never,
      signature: o.tamper ? signature.slice(0, -4) + 'AAAA' : signature,
      ...(o.createdAt ? { created_at: o.createdAt } : {}),
    });
    if (ins.error) throw ins.error;
    return { id, messageId: msg.data.id };
  }

  async function waitJob(id: string, ms = 15_000) {
    const end = Date.now() + ms;
    for (;;) {
      const { data } = await user.from('agent_jobs').select('*').eq('id', id).single();
      if (data && (data.status === 'done' || data.status === 'failed')) return data;
      if (Date.now() > end) throw new Error(`job ${id} stuck in ${data?.status}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async function newConversation() {
    const c = await user.from('conversations').insert({ user_id: userId, title: 'it' }).select('id').single();
    if (c.error) throw c.error;
    return c.data.id;
  }

  it('processes a signed job: streams AG-UI over SSE and Realtime, persists message + surfaces + todo', async () => {
    const { ok, ready, status } = await boot();
    expect(ok).toBe(true);
    expect(ready).toMatchObject({ type: 'ready' });
    expect(status.lines.some((l) => l.type === 'state' && l.state.coreOnline)).toBe(true);

    // a second device listening on the private user channel (what mobile / other PCs do)
    const relayed: AguiBroadcastPayload[] = [];
    const listener = createClient<Database>(e.url, e.anon, { auth: { persistSession: false, autoRefreshToken: false } });
    await listener.auth.setSession(session);
    await listener.realtime.setAuth();
    const ch = listener.channel(userChannel(userId), { config: { private: true } });
    ch.on('broadcast', { event: AGUI_BROADCAST_EVENT }, (m) => {
      const p = parseAguiPayload(m.payload);
      if (p.ok) relayed.push(p.value);
    });
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('realtime subscribe timeout')), 8000);
      ch.subscribe((s) => {
        if (s === 'SUBSCRIBED') (clearTimeout(t), resolve());
        if (s === 'CHANNEL_ERROR') (clearTimeout(t), reject(new Error('channel error')));
      });
    });

    // local SSE
    const ac = new AbortController();
    const sseEnvs: any[] = [];
    const sse = await fetch(`http://127.0.0.1:${ready!.port}/events?token=${ready!.controlToken}`, { signal: ac.signal });
    (async () => {
      const reader = sse.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value);
          for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
            const line = buf.slice(0, i).split('\n').find((l) => l.startsWith('data: '));
            buf = buf.slice(i + 2);
            if (line) sseEnvs.push(JSON.parse(line.slice(6)));
          }
        }
      } catch {
        /* aborted */
      }
    })();

    const conv = await newConversation();
    const job = await submitJob({ prompt: '내일 저녁 6시까지 우유 사기 할 일 추가해줘', conversationId: conv });
    const done = await waitJob(job.id);
    expect(done).toMatchObject({ status: 'done', error: null });
    expect((done.result as any).engine).toBe('ollama');
    expect(done.started_at).toBeTruthy();
    expect(done.finished_at).toBeTruthy();

    // persisted answer + surface + todo (created through the tool, RLS as the user)
    const { data: msgs } = await user.from('messages').select('*').eq('conversation_id', conv).eq('role', 'agent');
    expect(msgs).toHaveLength(1);
    expect(msgs![0]).toMatchObject({ status: 'complete', engine: 'ollama', device_id: deviceId, surface_ids: ['todos'] });
    expect(msgs![0]!.content).toContain('알겠어요.');
    expect(msgs![0]!.content).toContain('처리 완료');
    expect(msgs![0]!.run_id).toBe((done.result as any).run_id);
    const { data: surfaces } = await user.from('ui_surfaces').select('*').eq('message_id', msgs![0]!.id);
    expect(surfaces).toMatchObject([{ surface_id: 'todos', catalog_id: TARRY_CATALOG_ID }]);
    const { data: todos } = await user.from('todos').select('*').eq('title', '우유 사기');
    expect(todos).toHaveLength(1);
    expect(todos![0]!.due_at).toBe('2026-12-06T09:00:00+00:00');

    // heartbeat landed
    const { data: dev } = await user.from('devices').select('last_seen_at,memory_status').eq('id', deviceId).single();
    expect(dev!.last_seen_at).toBeTruthy();
    expect(dev!.memory_status).toBe('off'); // devices.memory_enabled defaults to false

    // AG-UI stream seen locally and relayed through Supabase Realtime, same ordered events
    await new Promise((r) => setTimeout(r, 500));
    ac.abort();
    const runId = (done.result as any).run_id as string;
    const typesOf = (envs: Array<{ runId: string; event?: any }>) => envs.filter((x) => x.runId === runId).map((x) => x.event?.type);
    const expected = ['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END', 'TOOL_CALL_START', 'TOOL_CALL_END', 'TOOL_CALL_RESULT', 'ACTIVITY_SNAPSHOT', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END', 'RUN_FINISHED'];
    expect(typesOf(sseEnvs)).toEqual(expected);
    expect(sseEnvs.filter((x) => x.runId === runId).map((x) => x.seq)).toEqual(expected.map((_, i) => i));
    expect(typesOf(relayed as any)).toEqual(expected);
    expect(sseEnvs.find((x) => x.event?.type === 'STATE_SNAPSHOT')?.event.snapshot).toMatchObject({ coreOnline: true, engine: 'ollama', availableEngines: ['ollama'] });
    await listener.removeChannel(ch);
  }, 60_000);

  it('publishes the agent catalog to the device row after start and stops after stop', async () => {
    const agentDir = mkdtempSync(join(tmpdir(), 'tarry-int-agent-'));
    const { rt, ok } = await boot({ agentDir, stateDir: mkdtempSync(join(tmpdir(), 'tarry-int-state-')) });
    expect(ok).toBe(true);
    const read = async () => (await admin.from('devices').select('agent_catalog').eq('id', deviceId).single()).data!.agent_catalog as { v?: number; commands?: Array<{ name: string }> } | null;
    await vi.waitFor(async () => expect(await read()).toMatchObject({ v: 1, commands: [{ name: 'mcp' }] }), { timeout: 10_000, interval: 100 });
    await rt.stop();
    await admin.from('devices').update({ agent_catalog: null }).eq('id', deviceId);
    await (rt as unknown as { catalog: Catalog }).catalog.addMcp('after-stop', { type: 'http', url: 'https://a.example' });
    await new Promise((r) => setTimeout(r, 1500));
    expect(await read()).toBeNull();
  }, 30_000);

  it('rejects a tampered signature and runs nothing', async () => {
    const conv = await newConversation();
    const bad = await submitJob({ prompt: '파일 다 지워', conversationId: conv, tamper: true });
    const done = await waitJob(bad.id);
    expect(done.status).toBe('failed');
    expect(done.error).toContain('bad_signature');
    const { data } = await user.from('messages').select('id').eq('conversation_id', conv).eq('role', 'agent');
    expect(data).toHaveLength(0);
  }, 30_000);

  it('reload_config applies engines.allowWrites to the running config and leaves it alone otherwise', async () => {
    const agentDir = mkdtempSync(join(tmpdir(), 'tarry-int-agent-'));
    const ws = mkdtempSync(join(tmpdir(), 'tarry-int-ws-'));
    const { rt, ok } = await boot({ agentDir, stateDir: mkdtempSync(join(tmpdir(), 'tarry-int-state-')) });
    expect(ok).toBe(true);
    const live = () => (rt as unknown as { config: { engines: { allowWrites: boolean }; workspaces: string[] } }).config;
    expect(live().engines.allowWrites).toBe(true);
    await rt.control({ action: 'reload_config', config: { engines: { allowWrites: false } } });
    expect(live().engines.allowWrites).toBe(false);
    await rt.control({ action: 'reload_config', config: { workspaces: [ws] } });
    expect(live().workspaces).toEqual([ws]);
    expect(live().engines.allowWrites).toBe(false);
    await rt.control({ action: 'reload_config', config: { workspaces: [ws], engines: { allowWrites: true } } });
    expect(live().engines.allowWrites).toBe(true);
    await rt.stop();
  }, 60_000);

  it('drains the offline backlog in FIFO order after a (re)start', async () => {
    // stop every running runtime: Core is "offline"
    for (const r of runtimes) await r.stop();
    const conv = await newConversation();
    const t0 = Date.now();
    const first = await submitJob({ prompt: '첫 번째', conversationId: conv, createdAt: new Date(t0 - 3000).toISOString() });
    const second = await submitJob({ prompt: '두 번째', conversationId: conv, createdAt: new Date(t0 - 2000).toISOString() });
    const third = await submitJob({ prompt: '세 번째', conversationId: conv, createdAt: new Date(t0 - 1000).toISOString() });
    const { data: queued } = await user.from('agent_jobs').select('id,status').in('id', [first.id, second.id, third.id]);
    expect(queued!.every((j) => j.status === 'queued')).toBe(true); // nothing lost while offline

    const { ok } = await boot();
    expect(ok).toBe(true);
    const [a, b, c] = await Promise.all([waitJob(first.id), waitJob(second.id), waitJob(third.id)]);
    expect([a.status, b.status, c.status]).toEqual(['done', 'done', 'done']);
    expect(Date.parse(a.finished_at!)).toBeLessThanOrEqual(Date.parse(b.started_at!));
    expect(Date.parse(b.finished_at!)).toBeLessThanOrEqual(Date.parse(c.started_at!));
  }, 60_000);

  it('enforces force release: stops, signs out, reports `revoked`, and refuses to restart', async () => {
    const { ok, status, exits } = await boot();
    expect(ok).toBe(true);
    // what the force-release edge function does (service role)
    const upd = await admin.from('devices').update({ is_core: false, revoked_at: new Date().toISOString() }).eq('id', deviceId);
    expect(upd.error).toBeNull();
    const end = Date.now() + 10_000;
    while (!exits.includes(EXIT.REVOKED) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
    expect(status.lines).toContainEqual({ type: 'revoked', reason: 'revoked_at', deviceId });
    expect(exits).toContain(EXIT.REVOKED);
    expect(status.lines.at(-1)).toEqual({ type: 'stopped' });

    // a restart with the same device id is refused before any network call
    const again = await boot();
    expect(again.ok).toBe(false);
    expect(again.status.lines).toContainEqual({ type: 'revoked', reason: 'previously_revoked', deviceId });
    expect(again.exits).toEqual([EXIT.REVOKED]);

    // and a job signed by the revoked device is no longer accepted by the database either
    const conv = await newConversation();
    await expect(submitJob({ prompt: 'x', conversationId: conv })).rejects.toBeTruthy();
  }, 60_000);
});

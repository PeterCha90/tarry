import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { generateKey, keyToBase64Url, sealJson } from '@tarry/relay/client';
import type { Engine } from '@tarry/shared';
import { EventHub } from '../src/agui/hub.js';
import { EngineManager } from '../src/engines/manager.js';
import { EngineError, type AdapterInput, type AdapterSink, type EngineAdapter } from '../src/engines/types.js';
import { JobProcessor } from '../src/jobs/processor.js';
import type { VerifiedJob } from '../src/jobs/queue.js';
import type { JobRow } from '../src/jobs/verify.js';
import { nullLogger } from '../src/log.js';
import { McpGateway } from '../src/mcp/server.js';
import { MemoryService } from '../src/memory/service.js';
import { SecretVault } from '../src/secrets/vault.js';
import { SessionStore } from '../src/sessions.js';
import { ConfirmBroker } from '../src/tools/render.js';
import type { BrowserDriver } from '../src/browser/driver.js';
import { testConfig } from './helpers/config.js';
import { FakeSupabase } from './helpers/fake-supabase.js';
import { DEVICE, NOW, USER, makeCatalog } from './helpers/tool-context.js';

const KEY = generateKey();
const VALUES = { name: '홍길동', birthdate: '19900101', phone: '01012345678', carrier: 'SKT' };
const sig = new AbortController().signal;

type Script = (i: AdapterInput, s: AdapterSink) => Promise<void> | void;

class FakeEngine implements EngineAdapter {
  calls: AdapterInput[] = [];
  supportsResume = true;
  readonly name: Engine = 'claude-code';
  constructor(private script: Script) {}
  async detect() {
    return { engine: this.name, installed: true, available: true };
  }
  async run(input: AdapterInput, sink: AdapterSink) {
    this.calls.push(input);
    await this.script(input, sink);
    return {};
  }
}

async function setup(opts: { script?: Script; browser?: 'ego' | 'aside' | null; throwProbe?: boolean; noKey?: boolean; duringOpen?: (v: SecretVault) => void; egoSkill?: boolean; allowWrites?: boolean } = {}) {
  const db = new FakeSupabase();
  const authCalls = { getUser: 0, updateUser: 0 };
  const vault = new SecretVault();
  (db as unknown as { auth: unknown }).auth = {
    getUser: async () => {
      authCalls.getUser++;
      opts.duringOpen?.(vault);
      return { data: { user: { id: USER, user_metadata: opts.noKey ? {} : { file_key: keyToBase64Url(KEY) } } }, error: null };
    },
    updateUser: async () => {
      authCalls.updateUser++;
      return { error: null };
    },
  };
  const stateDir = mkdtempSync(join(tmpdir(), 'tarry-sec-'));
  const config = testConfig({ stateDir, ...(opts.allowWrites === undefined ? {} : { engines: { allowWrites: opts.allowWrites } }) });
  const engine = new FakeEngine(opts.script ?? ((_i, s) => s.appendText('ok')));
  const manager = new EngineManager(() => config, nullLogger, [engine]);
  await manager.detect();
  const driver = { tag: 'driver' } as unknown as BrowserDriver;
  const probeBrowser = vi.fn(async (_ego: boolean) => {
    if (opts.throwProbe) throw new Error('boom');
    const browser = opts.browser === undefined ? 'ego' : opts.browser;
    return browser ? { browser, driver } : { browser: null };
  });
  const catalog = makeCatalog();
  if (opts.egoSkill !== undefined) {
    const prepareRun = catalog.prepareRun.bind(catalog);
    vi.spyOn(catalog, 'prepareRun').mockImplementation(async () => ({ ...(await prepareRun()), egoBrowser: opts.egoSkill!, egoInstalled: true }));
  }
  const proc = new JobProcessor({
    sb: db.asSb(),
    userId: USER,
    deviceId: DEVICE,
    getConfig: () => config,
    log: nullLogger,
    hub: new EventHub(null, nullLogger),
    engines: manager,
    mcp: new McpGateway(nullLogger),
    memory: new MemoryService({
      getConfig: () => config,
      log: nullLogger,
      onStatus: () => {},
      transportFactory: () => ({ listTools: async () => [], callTool: async () => ({ text: '{}', isError: false }), close: async () => {} }),
    }),
    sessions: SessionStore.at(stateDir),
    confirm: new ConfirmBroker(),
    vault,
    probeBrowser,
    catalog,
    now: () => NOW,
    fetchOg: async (url) => ({ url, title: 't', description: 'd', thumbnail: null, siteName: null, ok: true }),
  });
  return { db, proc, vault, engine, authCalls, probeBrowser, driver, stateDir };
}

function job(db: FakeSupabase, payload: Record<string, unknown>): VerifiedJob {
  const row = {
    id: randomUUID(), user_id: USER, message_id: randomUUID(), conversation_id: null, requested_by_device_id: DEVICE,
    engine: null, status: 'running', kind: 'chat', payload, result: null, error: null, signature: 'x',
    created_at: NOW.toISOString(), started_at: null, finished_at: null,
  } as JobRow;
  db.seed('agent_jobs', [row]);
  return { job: row, kind: 'chat', payload, deviceId: DEVICE };
}
const act = (action: string, surfaceId: string, context: Record<string, unknown> = {}) => ({ action: { action, surfaceId, context } });

describe('secure.* actions', () => {
  it('is on the fast lane', async () => {
    const t = await setup();
    expect(t.proc.isFastLane(job(t.db, act('secure.submit', 's1')).job)).toBe(true);
    expect(t.proc.isFastLane(job(t.db, act('secure.cancel', 's1')).job)).toBe(true);
  });

  it('opens the seal into the vault, and no value reaches the result or any stored row', async () => {
    const t = await setup();
    const waiting = t.vault.wait('s1', 'run-1', 5000);
    const sealed = await sealJson(KEY, { method: 'sms', values: VALUES });
    const out = await t.proc.handle(job(t.db, act('secure.submit', 's1', { sealed })), sig);
    expect(out.result).toMatchObject({ resolved: true, stale: false });
    const w = await waiting;
    expect(w.kind).toBe('submitted');
    if (w.kind === 'submitted') {
      expect(w.entry.method).toBe('sms');
      expect(t.vault.value(w.entry.ref, 'name')).toBe('홍길동');
    }
    const everything = JSON.stringify([out.result, t.db.tables]).split(sealed).join('<sealed>');
    for (const v of Object.values(VALUES)) expect(everything).not.toContain(v);
  });

  it('a seal made with another key is invalid', async () => {
    const t = await setup();
    const waiting = t.vault.wait('s1', 'run-1', 5000);
    const sealed = await sealJson(generateKey(), { method: 'sms', values: VALUES });
    const out = await t.proc.handle(job(t.db, act('secure.submit', 's1', { sealed })), sig);
    expect(out.result).toMatchObject({ resolved: true, invalid: true });
    expect((await waiting).kind).toBe('invalid');
  });

  it('with no waiter answers stale without fetching the key or opening the seal', async () => {
    const t = await setup();
    const sealed = await sealJson(KEY, { method: 'sms', values: VALUES });
    const out = await t.proc.handle(job(t.db, act('secure.submit', 's1', { sealed })), sig);
    expect(out.result).toMatchObject({ stale: true });
    expect(t.authCalls.getUser).toBe(0);
  });

  it('secure.cancel cancels the wait', async () => {
    const t = await setup();
    const waiting = t.vault.wait('s1', 'run-1', 5000);
    const out = await t.proc.handle(job(t.db, act('secure.cancel', 's1')), sig);
    expect(out.result).toMatchObject({ resolved: true });
    expect((await waiting).kind).toBe('cancelled');
  });
});

describe('the sealed submission leaves the server', () => {
  for (const waiting of [true, false]) {
    it(`erases the seal from the job row once handled (${waiting ? 'opened' : 'stale'})`, async () => {
      const t = await setup();
      if (waiting) void t.vault.wait('s1', 'run-1', 5000);
      const sealed = await sealJson(KEY, { method: 'sms', values: VALUES });
      const j = job(t.db, act('secure.submit', 's1', { sealed }));
      await t.proc.handle(j, sig);
      const row = (t.db.tables.agent_jobs ?? []).find((r) => r.id === j.job.id)!;
      expect(JSON.stringify(row.payload)).not.toContain(sealed);
      expect((row.payload as { action: { action: string; surfaceId: string } }).action).toMatchObject({ action: 'secure.submit', surfaceId: 's1' });
    });
  }
});

describe('secure.* edge cases', () => {
  it('cancel with nobody waiting is stale, not cancelled', async () => {
    const t = await setup();
    const out = await t.proc.handle(job(t.db, act('secure.cancel', 's1')), sig);
    expect(out.result).toMatchObject({ resolved: false, stale: true });
    expect(out.result).not.toHaveProperty('cancelled');
  });

  it('an account without a file key is invalid and no key is created', async () => {
    const t = await setup({ noKey: true });
    const waiting = t.vault.wait('s1', 'run-1', 5000);
    const sealed = await sealJson(KEY, { method: 'sms', values: VALUES });
    const out = await t.proc.handle(job(t.db, act('secure.submit', 's1', { sealed })), sig);
    expect(out.result).toMatchObject({ resolved: true, invalid: true });
    expect((await waiting).kind).toBe('invalid');
    expect(t.authCalls.updateUser).toBe(0);
  });

  it('a waiter that goes away while the seal is opening makes the submit stale and stores nothing', async () => {
    const t = await setup({ duringOpen: (v) => void v.cancel('s1') });
    const waiting = t.vault.wait('s1', 'run-1', 5000);
    const sealed = await sealJson(KEY, { method: 'sms', values: VALUES });
    const out = await t.proc.handle(job(t.db, act('secure.submit', 's1', { sealed })), sig);
    expect(out.result).toMatchObject({ resolved: false, stale: true });
    expect((await waiting).kind).toBe('cancelled');
    expect(JSON.stringify(out.result)).not.toContain('홍길동');
  });
});

describe('chat run wiring', () => {
  it('gives tools the browser, driver, vault and state dir', async () => {
    const t = await setup();
    await t.proc.handle(job(t.db, { prompt: '안녕' }), sig);
    const tools = t.engine.calls[0]!.tools!;
    expect(tools.browser).toBe('ego');
    expect(tools.driver).toBe(t.driver);
    expect(tools.vault).toBe(t.vault);
    expect(tools.stateDir).toBe(t.stateDir);
  });

  it('a failed detection means no browser and never fails the run', async () => {
    const t = await setup({ throwProbe: true });
    await expect(t.proc.handle(job(t.db, { prompt: '안녕' }), sig)).resolves.toBeTruthy();
    const tools = t.engine.calls[0]!.tools!;
    expect(tools.browser).toBeNull();
    expect(tools.driver).toBeUndefined();
  });

  it.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
    [false, false, false],
  ] as const)('ego counts only when its skill is on and writes are allowed (skill %s, writes %s -> %s)', async (egoSkill, allowWrites, usable) => {
    const t = await setup({ egoSkill, allowWrites });
    await t.proc.handle(job(t.db, { prompt: '안녕' }), sig);
    expect(t.probeBrowser).toHaveBeenCalledWith(usable);
  });

  it('marks Aside for the engine when it is the detected browser', async () => {
    const t = await setup({ browser: 'aside' });
    await t.proc.handle(job(t.db, { prompt: '안녕' }), sig);
    expect(t.engine.calls[0]!.capabilities?.asideInstalled).toBe(true);
  });

  it.each(['success', 'failure', 'abort'] as const)('wipes the run vault on %s', async (mode) => {
    let ref = '';
    const t = await setup({
      script: async (i, s) => {
        const p = i.tools!.vault!.wait('card', i.tools!.runId, 5000);
        i.tools!.vault!.submit('card', { values: { name: 'x' } });
        const w = await p;
        if (w.kind === 'submitted') ref = w.entry.ref;
        if (mode === 'failure') throw new Error('engine broke');
        if (mode === 'abort') throw new EngineError('stopped', 'aborted');
        s.appendText('ok');
      },
    });
    const run = t.proc.handle(job(t.db, { prompt: '안녕' }), sig);
    if (mode === 'success') await run;
    else await run.catch(() => undefined);
    expect(ref).not.toBe('');
    expect(t.vault.value(ref, 'name')).toBeNull();
  });
});

describe('a wait left open by the run', () => {
  it('ends aborted with the run, and a later secure.submit is stale', async () => {
    let waiting: Promise<{ kind: string }> | null = null;
    const t = await setup({
      script: (i) => {
        waiting = i.tools!.vault!.wait('card', i.tools!.runId, 600_000);
        throw new Error('engine crashed');
      },
    });
    await t.proc.handle(job(t.db, { prompt: '안녕' }), sig).catch(() => undefined);
    expect((await waiting!).kind).toBe('aborted');
    expect(t.vault.isWaiting('card')).toBe(false);
    const sealed = await sealJson(KEY, { method: 'sms', values: VALUES });
    const out = await t.proc.handle(job(t.db, act('secure.submit', 'card', { sealed })), sig);
    expect(out.result).toMatchObject({ stale: true });
  });
});

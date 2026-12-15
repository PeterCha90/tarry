import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentCatalogSchema, type CatalogView } from '@tarry/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Catalog } from '../src/catalog/registry.js';
import { startCatalogPublisher, toAgentCatalog } from '../src/catalog/publish.js';
import { nullLogger } from '../src/log.js';
import { FakeSupabase } from './helpers/fake-supabase.js';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'tarry-cp-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const newCatalog = () => new Catalog({ agentDir: join(tmp(), 'agent'), homeDir: tmp(), stateDir: tmp(), log: nullLogger, pathEnv: '' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup() {
  const sb = new FakeSupabase().seed('devices', [{ id: 'dev1', agent_catalog: null }]);
  const catalog = newCatalog();
  const updates: unknown[] = [];
  const orig = sb.from.bind(sb);
  sb.from = ((t: string) => {
    const q = orig(t) as any;
    const u = q.update.bind(q);
    q.update = (patch: any) => {
      if (t === 'devices' && 'agent_catalog' in patch) updates.push(patch.agent_catalog);
      return u(patch);
    };
    return q;
  }) as typeof sb.from;
  return { sb, catalog, updates };
}

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const emptyView: CatalogView = { skills: [], mcp: [], found: { skills: [], mcp: [] }, builtin: [] };

describe('toAgentCatalog', () => {
  it('builds a secret-free catalog', () => {
    const view: CatalogView = {
      skills: [
        { name: 'long', description: 'x'.repeat(300), enabled: true, source: 'local', origin: '/secret/path' },
        { name: 'gone', description: 'd', enabled: true, source: 'local', origin: 'o', missing: true },
      ],
      mcp: [{ name: 'web', type: 'http', enabled: true, source: 'manual', target: 'https://h.example/mcp?key=QS', codex: true }],
      found: { skills: [], mcp: [] },
      builtin: [],
    };
    const out = toAgentCatalog(view, 'en');
    expect(out.skills).toEqual([{ name: 'long', description: 'x'.repeat(200), enabled: true }]);
    expect(out.mcp).toEqual([{ name: 'web', type: 'http', enabled: true }]);
    expect(out.commands).toEqual([{ name: 'mcp', description: 'MCP servers and their status' }]);
    expect(AgentCatalogSchema.safeParse(out).success).toBe(true);
    const json = JSON.stringify(out);
    expect(json).not.toMatch(/h\.example|QS|secret/);
    expect(toAgentCatalog(view, 'ko').commands[0]!.description).toBe('MCP 서버 목록과 연결 상태');
  });
});

describe('toAgentCatalog limits', () => {
  const skill = (name: string, description: string, enabled = true) => ({ name, description, enabled, source: 'local' as const, origin: 'o' });

  it('clips by code point so no lone surrogate survives, wherever the emoji sits', () => {
    for (const pad of [198, 199, 200]) {
      const d = 'a'.repeat(pad) + '😀' + 'b'.repeat(10);
      const out = toAgentCatalog({ ...emptyView, skills: [skill('s', d)] }, 'en').skills[0]!.description;
      expect(Array.from(out).length).toBeLessThanOrEqual(200);
      expect(out).not.toMatch(LONE);
      expect(() => encodeURIComponent(out)).not.toThrow();
    }
    const out = toAgentCatalog({ ...emptyView, skills: [skill('s', 'a'.repeat(199) + '😀')] }, 'en').skills[0]!.description;
    expect(Array.from(out)).toHaveLength(200);
  });

  it('replaces lone surrogates and NUL already in the source text', () => {
    const out = toAgentCatalog({ ...emptyView, skills: [skill('s', 'x\uD83Dy\uDE00z\u0000')] }, 'en').skills[0]!.description;
    expect(out).toBe('x\uFFFDy\uFFFDz\uFFFD');
  });

  it('caps at 200 skills and 50 MCP servers, enabled first, otherwise in view order', () => {
    const skills = Array.from({ length: 230 }, (_, i) => skill(`s${i}`, 'd', i >= 20));
    const mcp = Array.from({ length: 60 }, (_, i) => ({ name: `m${i}`, type: 'http' as const, enabled: i >= 20, source: 'manual' as const, target: 't', codex: true }));
    const out = toAgentCatalog({ ...emptyView, skills, mcp }, 'en');
    expect(out.skills).toHaveLength(200);
    expect(out.skills.every((s) => s.enabled)).toBe(true);
    expect(out.skills[0]!.name).toBe('s20');
    expect(out.mcp).toHaveLength(50);
    expect(out.mcp[0]!.name).toBe('m20');
    const few = toAgentCatalog({ ...emptyView, skills: [skill('b', 'd', false), skill('a', 'd')] }, 'en');
    expect(few.skills.map((s) => s.name)).toEqual(['b', 'a']);
  });
});

describe('startCatalogPublisher', () => {
  const start = (t: ReturnType<typeof setup>, over: Partial<Parameters<typeof startCatalogPublisher>[0]> = {}) =>
    startCatalogPublisher({ catalog: t.catalog, sb: t.sb.asSb(), deviceId: 'dev1', lang: async () => 'en', log: nullLogger, debounceMs: 10, ...over });
  const row = (t: ReturnType<typeof setup>) => t.sb.tables.devices![0]!.agent_catalog as any;

  it('publishes at start and after changes, once per burst', async () => {
    const t = setup();
    const stop = start(t, { debounceMs: 100 });
    await vi.waitFor(() => expect(t.updates).toHaveLength(1));
    await t.catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await t.catalog.addMcp('b', { type: 'http', url: 'https://b.example' });
    await vi.waitFor(() => expect(row(t).mcp.map((m: any) => m.name)).toEqual(['a', 'b']));
    await sleep(250);
    expect(t.updates).toHaveLength(2);
    stop();
  });

  it('skips the write when the summary did not change', async () => {
    const t = setup();
    const stop = start(t);
    await vi.waitFor(() => expect(t.updates).toHaveLength(1));
    await t.catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await vi.waitFor(() => expect(t.updates).toHaveLength(2));
    await t.catalog.addMcp('a', { type: 'http', url: 'https://other.example' }, { replace: true });
    await sleep(100);
    expect(t.updates).toHaveLength(2);
    stop();
  });

  it('a failed write does not throw, logs only the message, and the next change retries', async () => {
    const t = setup();
    let fail = true;
    t.sb.injectError = (tbl, m) => (fail && tbl === 'devices' && m === 'update' ? { message: 'boom' } : null);
    const debug = vi.fn();
    const stop = start(t, { log: { ...nullLogger, debug } });
    await vi.waitFor(() => expect(debug).toHaveBeenCalledWith('agent catalog publish failed', { error: 'boom' }));
    fail = false;
    await t.catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await vi.waitFor(() => expect(row(t).mcp).toHaveLength(1));
    stop();
  });

  it('an update that matches no device row counts as a failed write and is retried', async () => {
    const t = setup();
    t.sb.tables.devices = [];
    const debug = vi.fn();
    const stop = start(t, { log: { ...nullLogger, debug } });
    await vi.waitFor(() => expect(debug).toHaveBeenCalledWith('agent catalog publish failed', { error: 'device row not found' }));
    t.sb.seed('devices', [{ id: 'dev1', agent_catalog: null }]);
    await t.catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await vi.waitFor(() => expect(row(t).mcp).toHaveLength(1));
    stop();
  });

  it('retries a failed publish on its own, doubling the wait up to the cap', async () => {
    const t = setup();
    let failures = 3;
    const attempts: number[] = [];
    t.sb.injectError = (tbl, m) => {
      if (tbl !== 'devices' || m !== 'update') return null;
      attempts.push(Date.now());
      return failures-- > 0 ? { message: 'offline' } : null;
    };
    const stop = start(t, { retryMs: 40, retryMaxMs: 100 });
    await vi.waitFor(() => expect(row(t)).not.toBeNull(), { timeout: 3000 });
    expect(attempts).toHaveLength(4);
    const gaps = attempts.slice(1).map((v, i) => v - attempts[i]!);
    expect(gaps[0]!).toBeGreaterThanOrEqual(35);
    expect(gaps[1]!).toBeGreaterThanOrEqual(70);
    expect(gaps[2]!).toBeGreaterThanOrEqual(90);
    await sleep(300);
    expect(attempts).toHaveLength(4);
    stop();
  });

  it('retries a zero-row publish, and stop cancels the retry timer', async () => {
    const t = setup();
    t.sb.tables.devices = [];
    const debug = vi.fn();
    const stop = start(t, { log: { ...nullLogger, debug }, retryMs: 30, retryMaxMs: 30 });
    await vi.waitFor(() => expect(debug.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 3000 });
    stop();
    const seen = debug.mock.calls.length;
    await sleep(150);
    expect(debug.mock.calls.length).toBe(seen);
  });

  it('a catalog change publishes at once and resets the retry wait', async () => {
    const t = setup();
    let fail = true;
    t.sb.injectError = (tbl, m) => (fail && tbl === 'devices' && m === 'update' ? { message: 'offline' } : null);
    const stop = start(t, { retryMs: 60_000 });
    await vi.waitFor(() => expect(t.updates).toHaveLength(1));
    fail = false;
    await t.catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await vi.waitFor(() => expect(row(t).mcp).toHaveLength(1));
    stop();
  });

  it('stop cancels a real pending debounce timer', async () => {
    const t = setup();
    const stop = start(t, { debounceMs: 80 });
    await vi.waitFor(() => expect(t.updates).toHaveLength(1));
    await t.catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    stop();
    await sleep(200);
    expect(t.updates).toHaveLength(1);
  });

  it('stop ignores an in-flight publish: no write, no log', async () => {
    const t = setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let first = true;
    const debug = vi.fn();
    const stop = start(t, {
      log: { ...nullLogger, debug },
      lang: async () => {
        if (first) {
          first = false;
          await gate;
        }
        return 'en';
      },
    });
    stop();
    release();
    await sleep(100);
    expect(t.updates).toHaveLength(0);
    expect(debug).not.toHaveBeenCalled();
    await t.catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await sleep(100);
    expect(t.updates).toHaveLength(0);
  });

  it('reads the language at each publish', async () => {
    const t = setup();
    let lang: 'ko' | 'en' = 'en';
    const stop = start(t, { lang: async () => lang });
    await vi.waitFor(() => expect(t.updates).toHaveLength(1));
    lang = 'ko';
    await t.catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await vi.waitFor(() => expect(row(t).commands[0].description).toBe('MCP 서버 목록과 연결 상태'));
    stop();
  });

  it('settles when list() itself changes the registry once (ego auto-add): bounded list() calls, one write', async () => {
    const t = setup();
    let listener: (() => void) | undefined;
    let calls = 0;
    const catalog = {
      async list() {
        calls++;
        if (calls === 1) setTimeout(() => listener?.(), 0);
        return emptyView;
      },
      onChange(l: () => void) {
        listener = l;
        return () => undefined;
      },
    } as unknown as Catalog;
    const stop = start(t, { catalog });
    await vi.waitFor(() => expect(t.updates).toHaveLength(1));
    await sleep(150);
    expect(t.updates).toHaveLength(1);
    expect(calls).toBeLessThanOrEqual(2);
    stop();
  });
});

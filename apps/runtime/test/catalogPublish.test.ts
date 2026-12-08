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

function setup(opts: { debounceMs?: number; lang?: () => Promise<'ko' | 'en'> } = {}) {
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
  return { sb, catalog, updates, opts };
}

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

describe('startCatalogPublisher', () => {
  it('publishes at start and after changes, once per burst', async () => {
    const { sb, catalog, updates } = setup();
    const stop = startCatalogPublisher({ catalog, sb: sb.asSb(), deviceId: 'dev1', lang: async () => 'en', log: nullLogger, debounceMs: 10 });
    await sleep(50);
    expect(updates).toHaveLength(1);
    await catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await catalog.addMcp('b', { type: 'http', url: 'https://b.example' });
    await sleep(80);
    expect(updates).toHaveLength(2);
    expect((sb.tables.devices![0]!.agent_catalog as any).mcp.map((m: any) => m.name)).toEqual(['a', 'b']);
    stop();
  });

  it('skips the write when the summary did not change', async () => {
    const { sb, catalog, updates } = setup();
    const stop = startCatalogPublisher({ catalog, sb: sb.asSb(), deviceId: 'dev1', lang: async () => 'en', log: nullLogger, debounceMs: 10 });
    await sleep(50);
    await catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await sleep(50);
    await catalog.addMcp('a', { type: 'http', url: 'https://other.example' }, { replace: true });
    await sleep(50);
    expect(updates).toHaveLength(2);
    stop();
  });

  it('a failed write does not throw, logs only the message, and the next change retries', async () => {
    const { sb, catalog, updates } = setup();
    let fail = true;
    sb.injectError = (t, m) => (fail && t === 'devices' && m === 'update' ? { message: 'boom' } : (null as any));
    const debug = vi.fn();
    const stop = startCatalogPublisher({ catalog, sb: sb.asSb(), deviceId: 'dev1', lang: async () => 'en', log: { ...nullLogger, debug }, debounceMs: 10 });
    await sleep(50);
    expect(debug).toHaveBeenCalledWith('agent catalog publish failed', { error: 'boom' });
    fail = false;
    await catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await sleep(50);
    expect((sb.tables.devices![0]!.agent_catalog as any).mcp).toHaveLength(1);
    expect(updates.length).toBeGreaterThanOrEqual(2);
    stop();
  });

  it('stop cancels a pending debounce and ignores an in-flight publish', async () => {
    const { sb, catalog, updates } = setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let first = true;
    const debug = vi.fn();
    const stop = startCatalogPublisher({
      catalog,
      sb: sb.asSb(),
      deviceId: 'dev1',
      lang: async () => {
        if (first) {
          first = false;
          await gate;
        }
        return 'en';
      },
      log: { ...nullLogger, debug },
      debounceMs: 10,
    });
    stop();
    release();
    await sleep(50);
    expect(updates).toHaveLength(0);
    expect(debug).not.toHaveBeenCalled();
    await catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await sleep(50);
    expect(updates).toHaveLength(0);
  });

  it('reads the language at each publish', async () => {
    const { sb, catalog } = setup();
    let lang: 'ko' | 'en' = 'en';
    const stop = startCatalogPublisher({ catalog, sb: sb.asSb(), deviceId: 'dev1', lang: async () => lang, log: nullLogger, debounceMs: 10 });
    await sleep(50);
    lang = 'ko';
    await catalog.addMcp('a', { type: 'http', url: 'https://a.example' });
    await sleep(50);
    expect((sb.tables.devices![0]!.agent_catalog as any).commands[0].description).toBe('MCP 서버 목록과 연결 상태');
    stop();
  });
});

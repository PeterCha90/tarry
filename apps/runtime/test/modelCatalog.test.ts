import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelEntry } from '@tarry/shared';
import { claudeModelFetcher, codexModelFetcher, MODEL_REFRESH_MS, MODEL_REFRESH_SLACK_MS, ModelCatalog, parseClaudeModels, parseCodexModels } from '../src/engines/modelCatalog.js';
import { testConfig } from './helpers/config.js';
import { nullLogger } from '../src/log.js';

const M1: ModelEntry[] = [{ id: 'a', name: 'A' }];
const T0 = Date.UTC(2026, 11, 19, 0, 0, 0);
let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tarry-models-'));
  file = join(dir, 'models.json');
});

function make(fetch: () => Promise<ModelEntry[]>, o: { now?: () => number; available?: boolean; onChange?: (d: unknown) => void; log?: typeof nullLogger } = {}) {
  return new ModelCatalog({
    file,
    fetchers: { codex: fetch },
    isAvailable: () => o.available ?? true,
    log: o.log ?? nullLogger,
    now: o.now,
    onChange: o.onChange,
  });
}

describe('parsers', () => {
  it('parseCodexModels keeps only listed models', () => {
    expect(
      parseCodexModels({
        models: [
          { slug: 'gpt-a', display_name: 'GPT-A', description: 'd', visibility: 'list' },
          { slug: 'gpt-b', display_name: 'GPT-B', visibility: 'hide' },
          { display_name: 'no slug', visibility: 'list' },
        ],
      }),
    ).toEqual([{ id: 'gpt-a', name: 'GPT-A', description: 'd' }]);
    expect(parseCodexModels('nope')).toEqual([]);
  });
  it('parseClaudeModels maps value, displayName and resolvedModel', () => {
    expect(parseClaudeModels([{ value: 'sonnet', displayName: 'Sonnet', description: 'x', resolvedModel: 'claude-sonnet-5' }, { displayName: 'no value' }])).toEqual([
      { id: 'sonnet', name: 'Sonnet', description: 'x', resolved: 'claude-sonnet-5' },
    ]);
    expect(parseClaudeModels(null)).toEqual([]);
  });
});

describe('ModelCatalog', () => {
  it('fetches on first refresh, then waits 12 hours', async () => {
    let t = T0;
    const f = vi.fn(async () => M1);
    const c = make(f, { now: () => t });
    await c.refresh();
    expect(f).toHaveBeenCalledTimes(1);
    t = T0 + MODEL_REFRESH_MS - MODEL_REFRESH_SLACK_MS - 60_000;
    await c.refresh();
    expect(f).toHaveBeenCalledTimes(1);
    t = T0 + MODEL_REFRESH_MS;
    await c.refresh();
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('a tick a few minutes early still refreshes, so a 12 hour timer is not stretched to 24', async () => {
    let t = T0;
    const f = vi.fn(async () => M1);
    const c = make(f, { now: () => t });
    await c.refresh();
    t = T0 + MODEL_REFRESH_MS - MODEL_REFRESH_SLACK_MS + 1000;
    await c.refresh();
    expect(f).toHaveBeenCalledTimes(2);
    t += MODEL_REFRESH_MS - MODEL_REFRESH_SLACK_MS - 1000;
    await c.refresh();
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('force ignores the 12 hours', async () => {
    const f = vi.fn(async () => M1);
    const c = make(f, { now: () => T0 });
    await c.refresh();
    await c.refresh({ force: true });
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('skips an engine that is not available', async () => {
    const f = vi.fn(async () => M1);
    const c = make(f, { available: false });
    await c.refresh();
    expect(f).not.toHaveBeenCalled();
    expect(c.data).toEqual({});
  });
  it('keeps the old list and fetchedAt when a fetch fails', async () => {
    let t = T0;
    let fail = false;
    const warn = vi.fn();
    const c = make(async () => { if (fail) throw new Error('boom'); return M1; }, { now: () => t, log: { ...nullLogger, warn } });
    await c.refresh();
    const before = structuredClone(c.data);
    fail = true;
    t = T0 + MODEL_REFRESH_MS;
    await expect(c.refresh()).resolves.toEqual(before);
    expect(warn).toHaveBeenCalled();
  });
  it('keeps the old list when a fetch returns nothing', async () => {
    let t = T0;
    let out = M1;
    const c = make(async () => out, { now: () => t });
    await c.refresh();
    out = [];
    t = T0 + MODEL_REFRESH_MS;
    await c.refresh();
    expect(c.data.codex?.models).toEqual(M1);
    expect(c.data.codex?.fetchedAt).toBe(new Date(T0).toISOString());
  });
  it('calls onChange and writes the file only when the models changed', async () => {
    let t = T0;
    const onChange = vi.fn();
    const c = make(async () => M1, { now: () => t, onChange });
    await c.refresh();
    expect(onChange).toHaveBeenCalledTimes(1);
    t = T0 + MODEL_REFRESH_MS;
    await c.refresh();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(c.data.codex?.fetchedAt).toBe(new Date(t).toISOString());
    // fetchedAt is persisted so a restart keeps the 12 hours
    expect(JSON.parse(await readFile(file, 'utf8')).codex.fetchedAt).toBe(new Date(t).toISOString());
  });
  it('reloads what it saved', async () => {
    await make(async () => M1, { now: () => T0 }).refresh();
    const f = vi.fn(async () => M1);
    const c = make(f, { now: () => T0 + 1000 });
    await c.load();
    expect(c.data.codex?.models).toEqual(M1);
    await c.refresh();
    expect(f).not.toHaveBeenCalled();
  });
  it('treats a broken file as empty', async () => {
    await writeFile(file, '{oops');
    const f = vi.fn(async () => M1);
    const c = make(f);
    await expect(c.load()).resolves.toBeUndefined();
    expect(c.data).toEqual({});
    await c.refresh();
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('fetchers', () => {
  const config = () => testConfig({ stateDir: dir });
  it('codexModelFetcher runs `debug models` with the adapter env and parses the output', async () => {
    const run = vi.fn(async (o: any) => {
      o.onLine('{"models":[');
      o.onLine('{"slug":"g","display_name":"G","visibility":"list"}]}');
      return { code: 0, signal: null, stderrTail: '' };
    });
    const c = config();
    c.engines.codexPath = process.execPath;
    c.engines.openaiApiKey = 'sk-test';
    await expect(codexModelFetcher(() => c, nullLogger, run as never)()).resolves.toEqual([{ id: 'g', name: 'G' }]);
    const o = run.mock.calls[0]![0];
    expect(o.args).toEqual(['debug', 'models']);
    expect(o.env.OPENAI_API_KEY).toBe('sk-test');
    expect(o.env.CODEX_HOME).toMatch(/codex-home$/);
  });
  it('codexModelFetcher rejects on a non-zero exit', async () => {
    const c = config();
    c.engines.codexPath = process.execPath;
    const run = async () => ({ code: 1, signal: null, stderrTail: 'x' });
    await expect(codexModelFetcher(() => c, nullLogger, run as never)()).rejects.toThrow();
  });
  it('claudeModelFetcher reads supportedModels and closes the query', async () => {
    const c = config();
    c.engines.claudePath = process.execPath;
    c.engines.anthropicApiKey = 'sk-ant';
    const close = vi.fn();
    const q = vi.fn(() => ({ supportedModels: async () => [{ value: 'haiku', displayName: 'Haiku' }], close }));
    await expect(claudeModelFetcher(() => c, q as never)()).resolves.toEqual([{ id: 'haiku', name: 'Haiku' }]);
    expect(close).toHaveBeenCalled();
    const opts = (q.mock.calls[0] as any)[0].options;
    expect(opts.env.ANTHROPIC_API_KEY).toBe('sk-ant');
    expect(opts.pathToClaudeCodeExecutable).toBe(process.execPath);
    expect(opts.tools).toEqual([]);
    expect(opts.mcpServers).toBeUndefined();
  });
});

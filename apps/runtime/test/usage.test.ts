import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nullLogger } from '../src/log.js';
import { summarize, tokensOf, UsageLog, type UsageRecord } from '../src/usage.js';

const NOW = new Date(2026, 11, 18, 15, 0, 0).getTime();
const file = async () => join(await mkdtemp(join(tmpdir(), 'tarry-usage-')), 'usage.jsonl');

describe('usage log', () => {
  it('reads the token shape of each engine', () => {
    expect(tokensOf('claude-code', { input_tokens: 3, cache_creation_input_tokens: 100, cache_read_input_tokens: 2000, output_tokens: 50 }))
      .toEqual({ input: 3, cacheWrite: 100, cacheRead: 2000, output: 50 });
    // Codex counts cached input inside input_tokens
    expect(tokensOf('codex', { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 40 }))
      .toEqual({ input: 200, cacheWrite: 0, cacheRead: 800, output: 40 });
    expect(tokensOf('codex', undefined)).toEqual({ input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
  });

  it('a continued session reports its running total: each run is charged only what it added', async () => {
    const f = await file();
    const log = new UsageLog(f, nullLogger, () => NOW);
    await log.record({ engine: 'claude-code', kind: 'chat', sessionId: 's1', costUsd: 0.5, usage: { output_tokens: 10 } });
    await log.record({ engine: 'claude-code', kind: 'chat', sessionId: 's1', costUsd: 0.7, usage: { output_tokens: 10 } });
    await log.record({ engine: 'claude-code', kind: 'wiki', sessionId: 's2', costUsd: 0.06, usage: { output_tokens: 5 } });
    const s = await log.summary();
    expect(s.today.costUsd).toBeCloseTo(0.76, 6);
    expect(s.today.runs).toBe(3);
    expect(s.byKind.map((k) => [k.kind, Number(k.costUsd.toFixed(2))])).toEqual([['chat', 0.7], ['wiki', 0.06]]);

    // the running total survives a restart
    const again = new UsageLog(f, nullLogger, () => NOW);
    await again.record({ engine: 'claude-code', kind: 'chat', sessionId: 's1', costUsd: 1.0, usage: { output_tokens: 10 } });
    expect((await again.summary()).today.costUsd).toBeCloseTo(1.06, 6);
    expect((await readFile(f, 'utf8')).trim().split('\n')).toHaveLength(4);
  });

  it('an engine without a cost figure counts tokens only, and says so', async () => {
    const log = new UsageLog(await file(), nullLogger, () => NOW);
    await log.record({ engine: 'codex', kind: 'chat', usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 40 } });
    await log.record({ engine: 'codex', kind: 'chat' });   // nothing reported: not a run worth a line
    const s = await log.summary();
    expect(s.today).toEqual({ costUsd: 0, runs: 1, tokens: 1040 });
    expect(s.unpricedRuns).toBe(1);
  });

  it('sums today, 7 days and 30 days by the local day', () => {
    const rec = (daysAgo: number, costUsd: number): UsageRecord => ({
      at: new Date(NOW - daysAgo * 86_400_000).toISOString(), engine: 'claude-code', kind: 'chat', costUsd,
      tokens: { input: 0, cacheWrite: 0, cacheRead: 0, output: 1 },
    });
    const s = summarize([rec(0, 1), rec(1, 2), rec(6, 4), rec(7, 8), rec(29, 16), rec(30, 32)], NOW);
    expect(s.today.costUsd).toBe(1);
    expect(s.last7.costUsd).toBe(7);
    expect(s.last30.costUsd).toBe(31);
  });
});

describe('background jobs', () => {
  it('run as plain completions on a small model, and every run is reported with its kind', async () => {
    const { EngineManager } = await import('../src/engines/manager.js');
    const { testConfig } = await import('./helpers/config.js');
    const seen: { model?: string; bare?: boolean }[] = [];
    const engine = {
      name: 'claude-code' as const,
      supportsResume: true,
      detect: async () => ({ engine: 'claude-code' as const, installed: true, available: true }),
      run: async (input: { model?: string; bare?: boolean }) => {
        seen.push({ model: input.model, bare: input.bare });
        return { sessionId: 's', finalText: 'ok', usage: { output_tokens: 3 }, costUsd: 0.01 };
      },
    };
    const used: string[] = [];
    const cfg = testConfig();
    const m = new EngineManager(() => cfg, nullLogger, [engine as never]);
    m.onUsage = (r) => used.push(`${r.kind}:${r.costUsd}`);
    const dir = await mkdtemp(join(tmpdir(), 'tarry-oneshot-'));
    await m.oneShot('claude-code', 'p', { cwd: dir, kind: 'wiki' });
    await m.oneShot('claude-code', 'p', { cwd: dir, kind: 'summary' });
    await m.oneShot('claude-code', 'p', { cwd: dir });
    expect(seen).toEqual([{ model: 'sonnet', bare: true }, { model: 'haiku', bare: true }, { model: 'haiku', bare: true }]);
    expect(used).toEqual(['wiki:0.01', 'summary:0.01', 'other:0.01']);
  });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelEntry } from '@tarry/shared';
import { MODEL_REFRESH_MS } from '../src/engines/modelCatalog.js';
import { ModelPublisher } from '../src/engines/modelPublisher.js';
import { ControlCommandSchema } from '../src/http/server.js';
import { nullLogger } from '../src/log.js';
import { MemoryStatusEmitter } from '../src/status.js';

const dirs: string[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const M: ModelEntry[] = [{ id: 'sonnet', name: 'Sonnet' }];

function make() {
  const dir = mkdtempSync(join(tmpdir(), 'tarry-models-'));
  dirs.push(dir);
  const status = new MemoryStatusEmitter();
  const fetch = vi.fn(async () => M);
  const pub = new ModelPublisher({
    file: join(dir, 'model-catalog.json'),
    fetchers: { 'claude-code': fetch },
    isAvailable: () => true,
    log: nullLogger,
    status,
  });
  return { pub, status, fetch };
}

describe('ControlCommandSchema: models', () => {
  it.each(['models_get', 'models_refresh'])('accepts %s', (action) => {
    expect(ControlCommandSchema.safeParse({ action }).success).toBe(true);
  });
});

describe('ModelPublisher', () => {
  it('publishes a models line after start with the fetched list', async () => {
    const { pub, status, fetch } = make();
    await pub.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(status.lines.filter((l) => l.type === 'models').at(-1)).toMatchObject({ engines: { 'claude-code': { models: M } } }));
    pub.stop();
  });

  it('models_refresh style force refetches inside 12 hours; a plain refresh does not', async () => {
    const { pub, fetch } = make();
    await pub.start();
    await vi.advanceTimersByTimeAsync(0);
    await pub.refresh();
    expect(fetch).toHaveBeenCalledTimes(1);
    const r = await pub.refresh({ force: true });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(r.engines['claude-code']?.models).toEqual(M);
    pub.stop();
  });

  it('shares one fetch between overlapping refreshes', async () => {
    const { pub, fetch } = make();
    let release!: () => void;
    fetch.mockImplementation(() => new Promise<ModelEntry[]>((r) => { release = () => r(M); }));
    const a = pub.refresh({ force: true });
    const b = pub.refresh({ force: true });
    await vi.advanceTimersByTimeAsync(0);
    release();
    await Promise.all([a, b]);
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockImplementation(async () => M);
    await pub.refresh({ force: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('emits a non-fatal model_unavailable error and keeps the notice for late windows', async () => {
    const { pub, status } = make();
    await pub.start();
    pub.notice({ engine: 'codex', model: 'gpt-old', slot: 'wiki' });
    expect(status.lines).toContainEqual(
      expect.objectContaining({ type: 'error', code: 'model_unavailable', fatal: false, engine: 'codex', model: 'gpt-old', slot: 'wiki' }),
    );
    expect(pub.get().unavailable).toEqual([{ engine: 'codex', model: 'gpt-old', slot: 'wiki' }]);
    pub.stop();
  });

  it('refreshes every 12 hours and stops after stop()', async () => {
    const { pub, fetch } = make();
    await pub.start();
    await vi.advanceTimersByTimeAsync(0);
    const base = fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(MODEL_REFRESH_MS + 10);
    expect(fetch.mock.calls.length).toBeGreaterThan(base);
    pub.stop();
    const after = fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(MODEL_REFRESH_MS * 3);
    expect(fetch.mock.calls.length).toBe(after);
  });
});

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { query as sdkQuery, type Options as SdkOptions } from '@anthropic-ai/claude-agent-sdk';
import type { Engine, EngineModels, ModelCatalogData, ModelEntry } from '@tarry/shared';
import type { RuntimeConfig } from '../config.js';
import type { Logger } from '../log.js';
import { codexHome } from './codex.js';
import { childEnv, resolveBinary, runProcess } from './process.js';
import { EngineError } from './types.js';

export const MODEL_REFRESH_MS = 12 * 60 * 60 * 1000;
/** fetchedAt is stamped a little after the timer starts, so a timer tick must not count as too early. */
export const MODEL_REFRESH_SLACK_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 20_000;

export type ModelFetcher = () => Promise<ModelEntry[]>;

export class ModelCatalog {
  private catalog: ModelCatalogData = {};
  private readonly now: () => number;

  constructor(
    private readonly o: {
      file: string;
      fetchers: Partial<Record<Engine, ModelFetcher>>;
      isAvailable(e: Engine): boolean;
      log: Logger;
      now?: () => number;
      onChange?: (d: ModelCatalogData) => void;
    },
  ) {
    this.now = o.now ?? Date.now;
  }

  get data(): ModelCatalogData {
    return this.catalog;
  }

  /** Read the saved file. A missing or broken file is an empty catalog. */
  async load(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.o.file, 'utf8')) as unknown;
      this.catalog = sanitize(raw);
    } catch {
      this.catalog = {};
    }
  }

  /** Fetch engines whose list is older than MODEL_REFRESH_MS (all of them with force). Never throws. */
  async refresh(opts: { force?: boolean } = {}): Promise<ModelCatalogData> {
    let changed = false;
    let touched = false;
    for (const [engine, fetcher] of Object.entries(this.o.fetchers) as [Engine, ModelFetcher | undefined][]) {
      if (!fetcher) continue;
      try {
        if (!this.o.isAvailable(engine)) continue;
        const at = Date.parse(this.catalog[engine]?.fetchedAt ?? '');
        if (!opts.force && Number.isFinite(at) && this.now() - at < MODEL_REFRESH_MS - MODEL_REFRESH_SLACK_MS) continue;
        const models = await fetcher();
        // an empty answer is more likely a hiccup than "no models"; keep what we know
        if (!models.length) {
          this.o.log.warn('model list came back empty', { engine });
          continue;
        }
        const prev = this.catalog[engine]?.models;
        const same = prev !== undefined && JSON.stringify(prev) === JSON.stringify(models);
        // fetchedAt moves even when nothing changed, so a restart keeps the 12 hours
        this.catalog = { ...this.catalog, [engine]: { fetchedAt: new Date(this.now()).toISOString(), models: same ? prev : models } };
        touched = true;
        if (!same) changed = true;
      } catch (e) {
        this.o.log.warn('model list fetch failed', { engine, error: e instanceof Error ? e.message : String(e) });
      }
    }
    if (touched) await this.save();
    if (changed) {
      try {
        this.o.onChange?.(this.catalog);
      } catch (e) {
        this.o.log.warn('model catalog listener failed', { error: e instanceof Error ? e.message : String(e) });
      }
    }
    return this.catalog;
  }

  private async save(): Promise<void> {
    try {
      await mkdir(dirname(this.o.file), { recursive: true });
      const tmp = `${this.o.file}.tmp`;
      await writeFile(tmp, JSON.stringify(this.catalog, null, 2));
      await rename(tmp, this.o.file);
    } catch (e) {
      this.o.log.warn('model catalog not saved', { error: e instanceof Error ? e.message : String(e) });
    }
  }
}

function sanitize(raw: unknown): ModelCatalogData {
  const out: ModelCatalogData = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const engine of ['claude-code', 'codex'] as const) {
    const v = (raw as Record<string, unknown>)[engine] as Partial<EngineModels> | undefined;
    if (v && typeof v.fetchedAt === 'string' && Array.isArray(v.models)) {
      out[engine] = { fetchedAt: v.fetchedAt, models: v.models.filter((m): m is ModelEntry => !!m && typeof m.id === 'string' && typeof m.name === 'string') };
    }
  }
  return out;
}

type J = Record<string, unknown>;

/** `codex debug models` prints `{ models: [{ slug, display_name, description, visibility }] }`. */
export function parseCodexModels(json: unknown): ModelEntry[] {
  const list = (json as J | null)?.models;
  if (!Array.isArray(list)) return [];
  const out: ModelEntry[] = [];
  for (const m of list as J[]) {
    if (!m || typeof m.slug !== 'string' || !m.slug || m.visibility !== 'list') continue;
    out.push({
      id: m.slug,
      name: typeof m.display_name === 'string' && m.display_name ? m.display_name : m.slug,
      ...(typeof m.description === 'string' && m.description ? { description: m.description } : {}),
    });
  }
  return out;
}

/** SDK `supportedModels()` entries: { value, displayName, description, resolvedModel }. */
export function parseClaudeModels(list: unknown): ModelEntry[] {
  if (!Array.isArray(list)) return [];
  const out: ModelEntry[] = [];
  for (const m of list as J[]) {
    if (!m || typeof m.value !== 'string' || !m.value) continue;
    out.push({
      id: m.value,
      name: typeof m.displayName === 'string' && m.displayName ? m.displayName : m.value,
      ...(typeof m.description === 'string' && m.description ? { description: m.description } : {}),
      ...(typeof m.resolvedModel === 'string' && m.resolvedModel ? { resolved: m.resolvedModel } : {}),
    });
  }
  return out;
}

export function codexModelFetcher(getConfig: () => RuntimeConfig, log: Logger, run: typeof runProcess = runProcess): ModelFetcher {
  return async () => {
    const c = getConfig();
    const path = await resolveBinary(c.engines.codexPath, 'codex');
    if (!path) throw new EngineError('codex not installed', 'unavailable');
    // same home and key as CodexAdapter.run, so the list is what a run would see
    const home = await codexHome(c);
    const lines: string[] = [];
    const res = await run({
      cmd: path,
      args: ['debug', 'models'],
      cwd: home,
      env: childEnv({ OPENAI_API_KEY: c.engines.openaiApiKey, CODEX_API_KEY: c.engines.openaiApiKey, CODEX_HOME: home }),
      signal: new AbortController().signal,
      timeoutMs: FETCH_TIMEOUT_MS,
      onLine: (l) => lines.push(l),
    });
    if (res.code !== 0) {
      log.warn('codex debug models failed', { code: res.code, stderr: res.stderrTail });
      throw new EngineError(`codex debug models exited with ${res.code}`, 'failed');
    }
    return parseCodexModels(JSON.parse(lines.join('\n')));
  };
}

export type ModelQuery = (args: { prompt: AsyncIterable<never>; options?: SdkOptions }) => { supportedModels(): Promise<unknown>; close(): void };

export function claudeModelFetcher(getConfig: () => RuntimeConfig, queryImpl: ModelQuery = sdkQuery as unknown as ModelQuery): ModelFetcher {
  return async () => {
    const c = getConfig();
    const path = await resolveBinary(c.engines.claudePath, 'claude');
    if (!path) throw new EngineError('claude not installed', 'unavailable');
    const ac = new AbortController();
    // a prompt that never yields: the SDK starts the engine and answers control requests, but sends nothing to the model
    const idle = new Promise<void>((resolve) => ac.signal.addEventListener('abort', () => resolve(), { once: true }));
    async function* prompt(): AsyncGenerator<never> {
      await idle;
    }
    const q = queryImpl({
      prompt: prompt(),
      options: {
        abortController: ac,
        cwd: tmpdir(),
        pathToClaudeCodeExecutable: path,
        env: { ...childEnv({ ANTHROPIC_API_KEY: c.engines.anthropicApiKey }), CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' },
        settingSources: [],
        tools: [],
      },
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      const list = await Promise.race([
        q.supportedModels(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new EngineError('model list timed out', 'timeout')), FETCH_TIMEOUT_MS);
        }),
      ]);
      return parseClaudeModels(list);
    } finally {
      if (timer) clearTimeout(timer);
      ac.abort();
      try {
        q.close();
      } catch {
        /* already closed */
      }
    }
  };
}

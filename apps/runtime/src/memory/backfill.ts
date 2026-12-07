import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Engine, Language } from '@tarry/shared';
import type { EngineManager } from '../engines/manager.js';
import { sanitizeForPrompt } from '../intents/bookmark.js';
import { errMessage, type Logger } from '../log.js';
import type { MemoryService } from './service.js';
import { splitPage, summarizeWith } from './summary.js';

/** A page title longer than this is the user's whole first question, not a summary. */
const SHORT_TITLE = 30;
const MAX_ATTEMPTED = 5000;
const FILE = 'memory-summaries.json';

export interface BackfillDeps {
  memory: MemoryService;
  engines: Pick<EngineManager, 'current' | 'available' | 'isAvailable' | 'oneShot'>;
  language: () => Promise<Language>;
  /** True while a chat (or any) job is running: the backfill waits. */
  isBusy: () => boolean;
  log: Logger;
  stateDir: string;
  /** Pause between two pages, so a run is a trickle and not a burst of engine calls. */
  pauseMs?: number;
  /** Wait between checks while busy / while memory is not up yet. */
  idleMs?: number;
  /** Give up waiting for memory after this long. */
  readyTimeoutMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface BackfillResult {
  summarized: number;
  stopped?: 'error' | 'aborted' | 'no_engine' | 'memory';
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });

/**
 * One-time summaries for pages written before they had short titles and descriptions: newest first, one page at a
 * time, only while no job is running. A page is tried at most once (`memory-summaries.json`); the first engine or
 * memory error ends the run and the page that failed stays untried for the next start. Pages go only to the
 * engine the user already uses.
 */
export class MemoryBackfill {
  private attempted: Set<string> | null = null;

  constructor(private readonly d: BackfillDeps) {}

  private get file(): string {
    return join(this.d.stateDir, FILE);
  }

  private async load(): Promise<Set<string>> {
    if (this.attempted) return this.attempted;
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as { attempted?: unknown };
      this.attempted = new Set(Array.isArray(raw.attempted) ? raw.attempted.filter((p): p is string => typeof p === 'string') : []);
    } catch {
      this.attempted = new Set();
    }
    return this.attempted;
  }

  private async mark(path: string): Promise<void> {
    const set = await this.load();
    set.add(path);
    const list = [...set].slice(-MAX_ATTEMPTED);
    try {
      await mkdir(this.d.stateDir, { recursive: true });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, JSON.stringify({ attempted: list }), 'utf8');
      await rename(tmp, this.file);
    } catch (e) {
      this.d.log.debug('memory summary ledger not saved', errMessage(e));
    }
  }

  private pickEngine(): Engine | null {
    const cur = this.d.engines.current;
    if (cur && this.d.engines.isAvailable(cur)) return cur;
    return this.d.engines.available()[0] ?? null;
  }

  async run(signal: AbortSignal): Promise<BackfillResult> {
    const sleep = this.d.sleep ?? defaultSleep;
    const idleMs = this.d.idleMs ?? 60_000;
    const pauseMs = this.d.pauseMs ?? 5_000;
    const done = new Set(await this.load());
    let summarized = 0;
    const stop = (stopped: NonNullable<BackfillResult['stopped']>): BackfillResult => ({ summarized, stopped });

    // memory comes up a little after the runtime does
    const deadline = Date.now() + (this.d.readyTimeoutMs ?? 120_000);
    while (!this.d.memory.ready) {
      if (signal.aborted) return stop('aborted');
      if (Date.now() > deadline) return stop('memory');
      await sleep(idleMs, signal);
    }

    let items;
    try {
      items = (await this.d.memory.list(100)).items;
    } catch (e) {
      this.d.log.debug('memory backfill: list failed', errMessage(e));
      return stop('memory');
    }
    const candidates = items.filter(
      (h) => h.path && /(^|\/)conversations\//.test(h.path) && !h.description && (!h.title || h.title.length > SHORT_TITLE) && !done.has(h.path),
    );

    for (const hit of candidates) {
      const path = hit.path!;
      for (;;) {
        if (signal.aborted) return stop('aborted');
        if (!this.d.isBusy()) break;
        await sleep(idleMs, signal);
      }
      const engine = this.pickEngine();
      if (!engine) return stop('no_engine');

      const page = await this.d.memory.readPage(path);
      if (!page) return stop('memory');
      const parts = splitPage(page.body);
      if (parts.description || page.truncated) {
        await this.mark(path);
        continue;
      }
      let summary;
      try {
        const lang = await this.d.language();
        summary = await summarizeWith(this.d.engines, engine, sanitizeForPrompt(parts.rest, 1800), { cwd: join(this.d.stateDir, 'assistant'), lang, signal });
      } catch (e) {
        this.d.log.debug('memory backfill: summary failed', errMessage(e));
        return stop(signal.aborted ? 'aborted' : 'error');
      }
      if (signal.aborted) return stop('aborted');
      if (summary) {
        const ok = await this.d.memory.writePage(page.scope, {
          path: page.path,
          kind: page.kind ?? 'conversation',
          title: summary.title,
          description: summary.description,
          abstract: summary.title,
          body: parts.rest,
          ...(page.pageId ? { expectedPageId: page.pageId } : {}),
        });
        if (ok) summarized++;
      }
      // tried: a page that answered nonsense, or changed while we were reading it, is not tried again
      await this.mark(path);
      await sleep(pauseMs, signal);
    }
    return { summarized };
  }
}

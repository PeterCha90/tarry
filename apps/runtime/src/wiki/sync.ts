// The wiki's background loop (modelled on memory/backfill.ts): waits while a job runs, one source at a time, a pause
// between model calls, a cap per pass. Sources go only to the engine the user already uses.
import type { Engine, Language } from '@tarry/shared';
import type { EngineManager } from '../engines/manager.js';
import { errMessage, type Logger } from '../log.js';
import { ingestBatchWith, lintOrphans, plainIngest, removeSourcePage, writeSource, EXISTING_TOPICS_IN_PROMPT, INGEST_BATCH, type IngestResult } from './ingest.js';
import type { LoadedSource } from './sources.js';
import type { RawSource, SourceListing } from './sources.js';
import { nodeKindOf, WikiStore } from './store.js';

export const MAX_CALLS_PER_PASS = 25;

/** How often the wiki asks ai-memory whether the conversations it no longer lists are still remembered. */
export const FORGOTTEN_CHECK_MS = 6 * 60 * 60 * 1000;
/** A note or file changed this recently is probably still being edited: it is read once it has been left alone. */
export const SETTLE_MS = 10 * 60_000;
/** New conversations wait until there are this many, or until the newest one is this old. */
export const CHAT_BATCH_MIN = 5;
export const CHAT_IDLE_MS = 30 * 60_000;

export interface WikiSyncDeps {
  store: WikiStore;
  engines: Pick<EngineManager, 'current' | 'available' | 'isAvailable' | 'oneShot'>;
  sources: () => Promise<SourceListing>;
  language: () => Promise<Language>;
  /**
   * Whether ai-memory still has a page (`<workspace>/<project>/<path>`). False only on a clear answer; null when it
   * cannot be told. What the wiki learned from a conversation goes when ai-memory forgets that conversation: ai-memory
   * decides by its own retention formula (age, how often and how recently the page was used), not by a fixed age.
   */
  memoryHas?: (pagePath: string) => Promise<boolean | null>;
  /** The device's memory switch. Off: no ingest at all. */
  enabled: () => boolean;
  /** True while a chat (or any) job is running: the loop waits. */
  isBusy: () => boolean;
  log: Logger;
  /** Working directory of the engine's one-shot calls. */
  cwd: string;
  /** Pause after each model call. */
  pauseMs?: number;
  /** Wait between checks while busy. */
  idleMs?: number;
  /** Time between passes. */
  intervalMs?: number;
  /** Delay before the first pass after start. */
  initialDelayMs?: number;
  /** `requestSync()` waits this long for more requests before it runs a pass. */
  debounceMs?: number;
  maxCalls?: number;
  /** Sources per model call. */
  batchSize?: number;
  settleMs?: number;
  chatBatchMin?: number;
  chatIdleMs?: number;
  /** A source read "plain" is offered to a model again after this long. */
  retryPlainMs?: number;
  now?: () => Date;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface SyncResult {
  ingested: number;
  plain: number;
  removed: number;
  calls: number;
  stopped?: 'disabled' | 'busy' | 'aborted' | 'limit' | 'error' | 'list';
}

export interface SyncState {
  syncing: boolean;
  pending: number;
  lastSyncAt: string | null;
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    t.unref?.();
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });

export class WikiSync {
  private syncing = false;
  private pending = 0;
  private lastSyncAt: string | null = null;
  private lastForgottenCheck = -Infinity;
  private loopAbort: AbortController | null = null;
  private wake: (() => void) | null = null;
  private requested = false;
  private debounce: NodeJS.Timeout | null = null;
  private loopDone: Promise<void> | null = null;

  constructor(private readonly d: WikiSyncDeps) {}

  get state(): SyncState {
    return { syncing: this.syncing, pending: this.pending, lastSyncAt: this.lastSyncAt };
  }

  private now(): Date {
    return this.d.now ? this.d.now() : new Date();
  }

  private pickEngine(): Engine | null {
    const cur = this.d.engines.current;
    if (cur && this.d.engines.isAvailable(cur)) return cur;
    return this.d.engines.available()[0] ?? null;
  }

  /** Ask for a pass soon (debounced). Safe to call from anywhere, any number of times. */
  requestSync(): void {
    if (!this.loopAbort || this.debounce) return;
    this.debounce = setTimeout(() => {
      this.debounce = null;
      this.requested = true;
      this.wake?.();
    }, this.d.debounceMs ?? 30_000);
    this.debounce.unref?.();
  }

  /** Start the loop: a first pass shortly after start, then every `intervalMs` or when requested. */
  start(parent?: AbortSignal): void {
    if (this.loopAbort) return;
    const ac = new AbortController();
    this.loopAbort = ac;
    parent?.addEventListener('abort', () => ac.abort(), { once: true });
    this.loopDone = this.loop(ac.signal).catch((e) => this.d.log.warn('wiki sync loop ended', errMessage(e)));
  }

  async stop(): Promise<void> {
    this.loopAbort?.abort();
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = null;
    this.wake?.();
    await this.loopDone;
    this.loopAbort = null;
    this.loopDone = null;
  }

  private async loop(signal: AbortSignal): Promise<void> {
    const sleep = this.d.sleep ?? defaultSleep;
    await sleep(this.d.initialDelayMs ?? 20_000, signal);
    while (!signal.aborted) {
      try {
        await this.runOnce(signal);
      } catch (e) {
        this.d.log.warn('wiki sync failed', errMessage(e));
      }
      if (signal.aborted) break;
      if (this.requested) {
        this.requested = false;
        continue;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        void sleep(this.d.intervalMs ?? 10 * 60_000, signal).then(resolve);
      });
      this.wake = null;
      this.requested = false;
    }
  }

  /** One pass. Never throws; a second call while one runs returns at once. */
  async runOnce(signal: AbortSignal = new AbortController().signal): Promise<SyncResult> {
    const r: SyncResult = { ingested: 0, plain: 0, removed: 0, calls: 0 };
    if (this.syncing) return { ...r, stopped: 'busy' };
    if (!this.d.enabled()) return { ...r, stopped: 'disabled' };
    this.syncing = true;
    try {
      return await this.pass(signal, r);
    } catch (e) {
      this.d.log.warn('wiki sync pass failed', errMessage(e));
      return { ...r, stopped: 'error' };
    } finally {
      this.syncing = false;
    }
  }

  private async waitIdle(signal: AbortSignal): Promise<boolean> {
    const sleep = this.d.sleep ?? defaultSleep;
    while (this.d.isBusy()) {
      if (signal.aborted) return false;
      await sleep(this.d.idleMs ?? 30_000, signal);
    }
    return !signal.aborted;
  }

  private async pass(signal: AbortSignal, r: SyncResult): Promise<SyncResult> {
    const { store } = this.d;
    const sleep = this.d.sleep ?? defaultSleep;
    await store.ensureSchema();
    const manifest = await store.loadManifest();
    this.lastSyncAt ??= manifest.lastSyncAt;
    const stop = (s: NonNullable<SyncResult['stopped']>): SyncResult => ({ ...r, stopped: s });

    let listing: SourceListing;
    try {
      listing = await this.d.sources();
    } catch (e) {
      this.d.log.warn('wiki: sources not listed', errMessage(e));
      return stop('list');
    }
    const forgotten = new Set(manifest.forgotten);
    const liveIds = new Set(listing.sources.map((s) => s.id));
    const nowMs = this.now().getTime();

    // a conversation ai-memory forgot (or the user deleted there) loses its page and mentions; a topic left empty goes
    // with lint at the end of the pass. ai-memory lists only its newest pages, so each unlisted one is asked about by
    // name, a few times a day. No clear "gone" answer: the page stays.
    if (this.d.memoryHas && nowMs - this.lastForgottenCheck >= FORGOTTEN_CHECK_MS) {
      let asked = true;
      for (const id of Object.keys(manifest.sources)) {
        if (nodeKindOf(id) !== 'chat' || liveIds.has(id)) continue;
        const origin = (await store.get(id))?.meta.source;
        if (!origin?.startsWith('memory/')) continue;
        const has = await this.d.memoryHas(origin.slice('memory/'.length));
        if (has === null) asked = false;
        if (has !== false) continue;
        if (!(await this.waitIdle(signal))) return stop('aborted');
        await store.exclusive(async () => {
          const title = manifest.sources[id]?.title ?? id;
          await removeSourcePage(store, id);
          delete manifest.sources[id];
          await store.saveManifest();
          await store.appendLog('remove', 'chat', title);
        });
        r.removed++;
      }
      if (asked) this.lastForgottenCheck = nowMs;
    }

    // sources that disappeared lose their page (a kind that could not be listed, and ai-memory pages, are left alone)
    for (const id of Object.keys(manifest.sources)) {
      const kind = nodeKindOf(id);
      if (kind === 'topic' || kind === 'chat' || !listing.complete.has(kind) || liveIds.has(id)) continue;
      if (!(await this.waitIdle(signal))) return stop('aborted');
      await store.exclusive(async () => {
        const title = manifest.sources[id]?.title ?? id;
        await removeSourcePage(store, id);
        delete manifest.sources[id];
        await store.saveManifest();
        await store.appendLog('remove', kind, title);
      });
      r.removed++;
    }

    const engine = this.pickEngine();
    const retryMs = this.d.retryPlainMs ?? 30 * 60_000;
    const todo: Array<{ src: RawSource; retry: boolean }> = [];
    for (const src of listing.sources) {
      if (forgotten.has(src.id)) continue;
      const m = manifest.sources[src.id];
      // a conversation used to carry its page's time in the fingerprint: that part is ignored
      const same = !!m && (m.fingerprint === src.fingerprint || (src.kind === 'chat' && m.fingerprint.endsWith(src.fingerprint)));
      if (!same) todo.push({ src, retry: false });
      else if (m!.ingested === 'plain') todo.push({ src, retry: true });
    }
    // new and changed first, newest first; plain sources waiting for a model come last
    todo.sort((a, b) => Number(a.retry) - Number(b.retry) || b.src.updatedAt.localeCompare(a.src.updatedAt));
    // pending counts only work that can run now: a plain source waits for an engine, and for its retry backoff
    const blocked = (m: { at: string }) => !engine || nowMs - Date.parse(m.at || '0') < retryMs;

    // Work that waits on purpose. A note still being edited is read once, when it has been left alone, not after
    // every pause. New conversations are read several at a time: when enough have gathered, or the talk has stopped.
    const age = (src: RawSource) => {
      const at = Date.parse(src.updatedAt);
      return Number.isFinite(at) ? nowMs - at : Infinity;
    };
    const settleMs = this.d.settleMs ?? SETTLE_MS;
    const newChats = todo.filter((t) => !t.retry && t.src.kind === 'chat');
    const holdChats =
      !!engine && newChats.length > 0 && newChats.length < (this.d.chatBatchMin ?? CHAT_BATCH_MIN) && Math.min(...newChats.map((t) => age(t.src))) < (this.d.chatIdleMs ?? CHAT_IDLE_MS);
    const held = (t: { src: RawSource; retry: boolean }) => !t.retry && !!engine && (t.src.kind === 'chat' ? holdChats : age(t.src) < settleMs);
    const queue = todo.filter((t) => !held(t) && !(t.retry && blocked(manifest.sources[t.src.id]!)));
    this.pending = queue.length;

    const maxCalls = this.d.maxCalls ?? MAX_CALLS_PER_PASS;
    const size = engine ? Math.max(1, this.d.batchSize ?? INGEST_BATCH) : 1;
    const lang = await this.d.language();
    let failed = false;
    for (let at = 0; at < queue.length && !failed; at += size) {
      if (signal.aborted) return this.finish(r, 'aborted');
      if (!this.d.enabled()) return this.finish(r, 'disabled');
      if (!(await this.waitIdle(signal))) return this.finish(r, 'aborted');
      if (engine && r.calls >= maxCalls) {
        await this.close(r);
        return { ...r, stopped: 'limit' };
      }

      const chunk: Array<{ src: RawSource; retry: boolean; loaded: LoadedSource }> = [];
      for (const t of queue.slice(at, at + size)) {
        let loaded;
        try {
          loaded = await t.src.load();
        } catch (e) {
          this.d.log.debug('wiki: source not loaded', `${t.src.id}: ${errMessage(e)}`);
          continue;
        }
        if (!loaded) {
          this.pending = Math.max(0, this.pending - 1);
          continue;
        }
        chunk.push({ ...t, loaded });
      }
      if (chunk.length === 0) continue;

      let results: (IngestResult | null)[] = chunk.map(() => null);
      if (engine) {
        r.calls++;
        try {
          const existing = (await store.all())
            .filter((p) => p.meta.kind === 'topic')
            .sort((a, b) => b.links.length - a.links.length)
            .slice(0, EXISTING_TOPICS_IN_PROMPT)
            .map((p) => p.meta.title);
          results = await ingestBatchWith(
            this.d.engines,
            engine,
            { items: chunk.map((c) => ({ kind: c.src.kind, text: c.loaded.text })), existingTopics: existing },
            { cwd: this.d.cwd, lang, signal },
          );
        } catch (e) {
          if (signal.aborted) return this.finish(r, 'aborted');
          this.d.log.debug('wiki: engine failed', errMessage(e));
          failed = true;
        }
      }
      if (!this.d.enabled()) return this.finish(r, 'disabled');

      let usedModel = false;
      for (const [k, { src, retry, loaded }] of chunk.entries()) {
        let result = results[k] ?? null;
        const how = result ? 'llm' : 'plain';
        if (!result) {
          // a source that is already there as plain stays as it is; the model just did not help this time
          if (retry) {
            manifest.sources[src.id]!.at = this.now().toISOString();
            await store.saveManifest();
            this.pending = Math.max(0, this.pending - 1);
            continue;
          }
          result = plainIngest(src, loaded);
        }
        const done = result;
        let skipped = false;
        await store.exclusive(async () => {
          // forgotten while the model was reading it: do not write it back
          if (manifest.forgotten.includes(src.id)) {
            skipped = true;
            return;
          }
          const written = await writeSource(store, src, loaded, done, how, new Set(manifest.forgotten));
          manifest.sources[src.id] = { fingerprint: src.fingerprint, ingested: how, topics: written.topics, title: written.title, at: this.now().toISOString() };
          await store.saveManifest();
          await store.appendLog('ingest', src.kind, written.title);
        });
        this.pending = Math.max(0, this.pending - 1);
        if (skipped) continue;
        if (how === 'llm') {
          r.ingested++;
          usedModel = true;
        } else r.plain++;
      }
      if (!failed && usedModel) await sleep(this.d.pauseMs ?? 5_000, signal);
    }
    // the rest runs on the next pass: do not keep the apps polling while the engine is failing
    if (failed) this.pending = 0;
    await this.close(r);
    return failed ? { ...r, stopped: 'error' } : r;
  }

  private async finish(r: SyncResult, s: NonNullable<SyncResult['stopped']>): Promise<SyncResult> {
    await this.close(r).catch(() => undefined);
    return { ...r, stopped: s };
  }

  /** End of a pass: lint, index, timestamp. */
  private async close(r: SyncResult): Promise<void> {
    const { store } = this.d;
    await store.exclusive(async () => {
      const manifest = await store.loadManifest();
      const orphans = await lintOrphans(store);
      for (const id of orphans) await store.appendLog('lint', 'topic', id.slice('topics/'.length));
      if (r.ingested + r.plain + r.removed + orphans.length > 0) await store.writeIndex();
      this.lastSyncAt = this.now().toISOString();
      manifest.lastSyncAt = this.lastSyncAt;
      await store.saveManifest();
    });
  }
}

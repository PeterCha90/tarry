// What the AI engine used, run by run: tokens and (when the engine reports one) an estimated cost. Kept on this
// PC only, in <stateDir>/usage.jsonl, one line per run.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Engine } from '@tarry/shared';
import { errMessage, type Logger } from './log.js';

/** What the run was for. */
export type UsageKind = 'chat' | 'wiki' | 'summary' | 'title' | 'bookmark' | 'other';
export const USAGE_KINDS: readonly UsageKind[] = ['chat', 'wiki', 'summary', 'title', 'bookmark', 'other'];

export interface UsageTokens {
  /** Input that was not read from the cache. */
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

export interface UsageRecord {
  at: string;
  engine: Engine;
  kind: UsageKind;
  tokens: UsageTokens;
  /** Estimated cost of this run in USD; null when the engine reports none. */
  costUsd: number | null;
  sessionId?: string;
  /** The engine's running total for the session, kept to work out the next run's share. */
  sessionCostUsd?: number;
}

export interface UsageRun {
  engine: Engine;
  kind: UsageKind;
  /** The engine's own usage object, in its own shape. */
  usage?: unknown;
  /** The engine's cost figure. Claude reports a running total per session, not the cost of one run. */
  costUsd?: number;
  sessionId?: string;
}

export interface UsageTotals {
  costUsd: number;
  runs: number;
  tokens: number;
}

export interface UsageSummary {
  today: UsageTotals;
  last7: UsageTotals;
  last30: UsageTotals;
  /** Last 30 days, biggest first; kinds with no run are left out. */
  byKind: (UsageTotals & { kind: UsageKind })[];
  /** Runs of the last 30 days whose engine gave no cost: their tokens are counted, their cost is not. */
  unpricedRuns: number;
}

const DAY_MS = 86_400_000;
const KEEP_DAYS = 90;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** Each engine counts tokens in its own shape. */
export function tokensOf(engine: Engine, usage: unknown): UsageTokens {
  const u = (usage && typeof usage === 'object' ? usage : {}) as Record<string, unknown>;
  if (engine === 'claude-code') {
    return {
      input: num(u.input_tokens),
      cacheWrite: num(u.cache_creation_input_tokens),
      cacheRead: num(u.cache_read_input_tokens),
      output: num(u.output_tokens),
    };
  }
  if (engine === 'codex') {
    // Codex counts cached input inside input_tokens
    const cached = num(u.cached_input_tokens);
    return { input: Math.max(0, num(u.input_tokens) - cached), cacheWrite: 0, cacheRead: cached, output: num(u.output_tokens) };
  }
  return { input: num(u.prompt_tokens), cacheWrite: 0, cacheRead: 0, output: num(u.completion_tokens) };
}

const totalTokens = (t: UsageTokens): number => t.input + t.cacheWrite + t.cacheRead + t.output;

/** Start of the local day `daysAgo` days before `now`. */
function dayStart(now: number, daysAgo: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime() - daysAgo * DAY_MS;
}

export function summarize(records: UsageRecord[], now: number): UsageSummary {
  const zero = (): UsageTotals => ({ costUsd: 0, runs: 0, tokens: 0 });
  const add = (t: UsageTotals, r: UsageRecord) => {
    t.costUsd += r.costUsd ?? 0;
    t.runs += 1;
    t.tokens += totalTokens(r.tokens);
  };
  const out: UsageSummary = { today: zero(), last7: zero(), last30: zero(), byKind: [], unpricedRuns: 0 };
  const kinds = new Map<UsageKind, UsageTotals>();
  const from = { today: dayStart(now, 0), last7: dayStart(now, 6), last30: dayStart(now, 29) };
  for (const r of records) {
    const at = Date.parse(r.at);
    if (!(at >= from.last30)) continue;
    add(out.last30, r);
    if (at >= from.last7) add(out.last7, r);
    if (at >= from.today) add(out.today, r);
    if (r.costUsd === null) out.unpricedRuns += 1;
    let k = kinds.get(r.kind);
    if (!k) kinds.set(r.kind, (k = zero()));
    add(k, r);
  }
  out.byKind = [...kinds].map(([kind, t]) => ({ kind, ...t })).sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens);
  return out;
}

export class UsageLog {
  private records: UsageRecord[] = [];
  private readonly sessionCost = new Map<string, number>();
  private loaded: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      let text = '';
      try {
        text = await readFile(this.file, 'utf8');
      } catch {
        return;   // first run
      }
      const cutoff = this.now() - KEEP_DAYS * DAY_MS;
      const all: UsageRecord[] = [];
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
          all.push(JSON.parse(line) as UsageRecord);
        } catch {
          /* a cut-off line: skip it */
        }
      }
      for (const r of all) if (r.sessionId && typeof r.sessionCostUsd === 'number') this.sessionCost.set(r.sessionId, r.sessionCostUsd);
      this.records = all.filter((r) => Date.parse(r.at) >= cutoff);
      if (this.records.length < all.length) {
        await writeFile(this.file, this.records.map((r) => `${JSON.stringify(r)}\n`).join(''), { mode: 0o600 }).catch(() => undefined);
      }
    })();
    return this.loaded;
  }

  /** Never throws: a failed write must not fail the run it describes. */
  record(run: UsageRun): Promise<void> {
    this.writing = this.writing.then(async () => {
      try {
        await this.load();
        const tokens = tokensOf(run.engine, run.usage);
        let costUsd: number | null = run.engine === 'ollama' ? 0 : null;
        let sessionCostUsd: number | undefined;
        if (typeof run.costUsd === 'number' && Number.isFinite(run.costUsd) && run.costUsd >= 0) {
          // a continued session reports its total so far: this run's share is what was added to it
          const before = run.sessionId ? (this.sessionCost.get(run.sessionId) ?? 0) : 0;
          costUsd = run.costUsd >= before ? run.costUsd - before : run.costUsd;
          if (run.sessionId) {
            sessionCostUsd = run.costUsd;
            this.sessionCost.set(run.sessionId, run.costUsd);
          }
        }
        if (costUsd === null && totalTokens(tokens) === 0) return;   // the engine said nothing about this run
        const rec: UsageRecord = {
          at: new Date(this.now()).toISOString(),
          engine: run.engine,
          kind: run.kind,
          tokens,
          costUsd,
          ...(run.sessionId ? { sessionId: run.sessionId } : {}),
          ...(sessionCostUsd !== undefined ? { sessionCostUsd } : {}),
        };
        this.records.push(rec);
        await mkdir(dirname(this.file), { recursive: true });
        await appendFile(this.file, `${JSON.stringify(rec)}\n`, { mode: 0o600 });
      } catch (e) {
        this.log.warn('usage record failed', { error: errMessage(e) });
      }
    });
    return this.writing;
  }

  async summary(): Promise<UsageSummary> {
    await this.load();
    await this.writing;
    return summarize(this.records, this.now());
  }
}

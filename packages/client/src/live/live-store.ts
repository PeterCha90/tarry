import {
  INITIAL_SHARED_STATE,
  SharedStateSchema,
  isRefEnvelope,
  parseAguiPayload,
  type AguiRefEnvelope,
  type SharedState,
} from '@tarry/shared';
import { isPlainObject } from '../util.js';
import { applyPatch, type PatchOp } from './json-patch.js';
import { newLiveRun, reduceRun, type LiveRun } from './run-state.js';
import { RunSequencer } from './sequencer.js';
import type { Language } from '@tarry/shared';

type RawEvent = Record<string, unknown> & { type: string };

/** Resolves a `{ table, id }` ref envelope (event bigger than the broadcast limit) to the AG-UI event it stands for. */
export type RefResolver = (ref: AguiRefEnvelope['ref']) => Promise<RawEvent | null>;

export interface LiveSnapshot {
  readonly runs: Readonly<Record<string, LiveRun>>;
  /** Run ids in first-seen order. */
  readonly order: readonly string[];
  /** Shared state from STATE_SNAPSHOT / STATE_DELTA (Core online, engines, queue length, memory). */
  readonly shared: SharedState;
  /** Broadcast payloads that failed validation (diagnostics). */
  readonly rejected: number;
}

export interface LiveStoreOptions {
  resolveRef?: RefResolver;
  gapTimeoutMs?: number;
  /** Runs kept in memory (oldest finished runs are dropped first). */
  maxRuns?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onProblem?: (message: string, detail?: unknown) => void;
  /** Language of fallback texts (run errors without a message). Default Korean. */
  language?: () => Language;
}

interface Item {
  seq: number;
  runId: string;
  event: RawEvent | null;
  ref: Promise<RawEvent | null> | null;
}

/**
 * Turns the stream of `agui` broadcast envelopes into UI state:
 * reorder by seq per run -> resolve {ref} envelopes -> reduce text / tool calls / a2ui surfaces.
 * `useSyncExternalStore(store.subscribe, store.getSnapshot)` compatible.
 */
export class LiveChatStore {
  private snapshot: LiveSnapshot = { runs: {}, order: [], shared: INITIAL_SHARED_STATE, rejected: 0 };
  private listeners = new Set<() => void>();
  private sequencers = new Map<string, RunSequencer<Item>>();
  private chain: Promise<void> = Promise.resolve();
  private readonly maxRuns: number;

  constructor(private readonly opts: LiveStoreOptions = {}) {
    this.maxRuns = opts.maxRuns ?? 20;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): LiveSnapshot => this.snapshot;

  getRun(runId: string): LiveRun | undefined {
    return this.snapshot.runs[runId];
  }

  /** Feed one raw broadcast payload (the `payload` of the `agui` broadcast event). */
  ingest(raw: unknown): void {
    const parsed = parseAguiPayload(raw);
    if (!parsed.ok) {
      this.commit({ ...this.snapshot, rejected: this.snapshot.rejected + 1 });
      this.opts.onProblem?.('invalid agui payload', parsed.error);
      return;
    }
    const p = parsed.value;
    let item: Item;
    if (isRefEnvelope(p)) {
      const resolver = this.opts.resolveRef;
      item = {
        seq: p.seq,
        runId: p.runId,
        event: null,
        ref: resolver ? resolver(p.ref).catch(() => null) : Promise.resolve(null),
      };
    } else {
      item = { seq: p.seq, runId: p.runId, event: p.event as unknown as RawEvent, ref: null };
    }
    this.sequencerFor(item.runId).push(item);
  }

  /** Resolves when everything ingested so far has been applied (tests, graceful teardown). */
  idle(): Promise<void> {
    return this.chain;
  }

  /** Release buffered envelopes of every run (e.g. before a snapshot read). */
  flush(): void {
    for (const s of this.sequencers.values()) s.flush();
  }

  dropRun(runId: string): void {
    this.sequencers.get(runId)?.dispose();
    this.sequencers.delete(runId);
    if (!(runId in this.snapshot.runs)) return;
    const { [runId]: _gone, ...runs } = this.snapshot.runs;
    this.commit({ ...this.snapshot, runs, order: this.snapshot.order.filter((r) => r !== runId) });
  }

  clear(): void {
    for (const s of this.sequencers.values()) s.dispose();
    this.sequencers.clear();
    this.commit({ runs: {}, order: [], shared: INITIAL_SHARED_STATE, rejected: 0 });
  }

  /** Disposes timers; the store can still be read afterwards. */
  dispose(): void {
    for (const s of this.sequencers.values()) s.dispose();
    this.sequencers.clear();
    this.listeners.clear();
  }

  // ---------------------------------------------------------------------------

  private sequencerFor(runId: string): RunSequencer<Item> {
    let s = this.sequencers.get(runId);
    if (!s) {
      s = new RunSequencer<Item>((items) => this.enqueue(items), {
        gapTimeoutMs: this.opts.gapTimeoutMs,
        isStart: (i) => i.event?.type === 'RUN_STARTED',
        onGap: (expected, to) => this.opts.onProblem?.(`run ${runId}: skipped seq ${expected}..${to - 1}`),
        setTimer: this.opts.setTimer,
        clearTimer: this.opts.clearTimer,
      });
      this.sequencers.set(runId, s);
    }
    return s;
  }

  private enqueue(items: Item[]): void {
    this.chain = this.chain.then(async () => {
      for (const item of items) {
        const event = item.event ?? (await item.ref);
        if (!event) {
          this.opts.onProblem?.(`run ${item.runId}: unresolved ref at seq ${item.seq}`);
          continue;
        }
        this.apply(item.runId, item.seq, event);
      }
    });
  }

  private apply(runId: string, seq: number, event: RawEvent): void {
    let shared = this.snapshot.shared;
    if (event.type === 'STATE_SNAPSHOT') {
      const r = SharedStateSchema.partial().safeParse(event.snapshot);
      if (r.success) shared = { ...shared, ...(r.data as Partial<SharedState>) };
    } else if (event.type === 'STATE_DELTA' && Array.isArray(event.delta)) {
      try {
        const r = SharedStateSchema.safeParse(applyPatch(shared, event.delta as PatchOp[]));
        if (r.success) shared = r.data;
      } catch (e) {
        this.opts.onProblem?.('STATE_DELTA failed', e);
      }
    }

    const prev = this.snapshot.runs[runId];
    const run = reduceRun(prev ?? newLiveRun(runId), event, seq, this.opts.language?.());
    let runs: Record<string, LiveRun> = { ...this.snapshot.runs, [runId]: run };
    let order = prev ? this.snapshot.order : [...this.snapshot.order, runId];
    if (order.length > this.maxRuns) {
      const victim = order.find((id) => id !== runId && runs[id]?.status !== 'running');
      if (victim) {
        const { [victim]: _drop, ...rest } = runs;
        runs = rest;
        order = order.filter((id) => id !== victim);
        this.sequencers.get(victim)?.dispose();
        this.sequencers.delete(victim);
      }
    }
    this.commit({ ...this.snapshot, runs, order, shared });
  }

  private commit(next: LiveSnapshot): void {
    this.snapshot = Object.freeze(next);
    for (const l of [...this.listeners]) l();
  }
}

/**
 * Default ref resolver: reads the row the envelope points to and extracts the AG-UI event
 * (columns tried in order: `event`, `payload`, `data`, then the row itself when it has a `type`).
 */
export function createRowRefResolver(
  fetchRow: (table: string, id: string) => Promise<Record<string, unknown> | null>,
): RefResolver {
  return async ({ table, id }) => {
    const row = await fetchRow(table, id);
    if (!row) return null;
    for (const key of ['event', 'payload', 'data']) {
      const v = row[key];
      if (isPlainObject(v) && typeof v.type === 'string') return v as RawEvent;
    }
    return typeof row.type === 'string' ? (row as RawEvent) : null;
  };
}

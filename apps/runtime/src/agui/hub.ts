import { randomUUID } from 'node:crypto';
import {
  A2UI_ACTIVITY_TYPE,
  EventType,
  exceedsBroadcastLimit,
  MAX_BROADCAST_BYTES,
  wrapEvent,
  type AguiBroadcastPayload,
  type AguiEnvelope,
  type AGUIEvent,
} from '@tarry/shared';
import { errMessage, type Logger } from '../log.js';

/** Sends an envelope to every other device (Supabase Realtime in production). */
export interface Broadcaster {
  send(payload: AguiBroadcastPayload): Promise<void>;
}

export type EventRef = { table: string; id: string };
/** Persists an oversized event and returns where it lives. May return null when impossible. */
export type RefProvider = () => Promise<EventRef | null>;

/** Default home for oversized events: stores the whole envelope event (e.g. in `agui_event_blobs`). */
export type BlobStore = (env: AguiEnvelope) => Promise<EventRef | null>;

/** Biggest string kept when an oversized event cannot be stored by reference. */
const SHRINK_STRING_BYTES = 60 * 1024;

/**
 * Fan-out point for AG-UI envelopes: local SSE listeners get the full envelope immediately,
 * remote devices get it through the (ordered) broadcaster; events > 200 KB are stored and sent by ref.
 */
export class EventHub {
  private readonly listeners = new Set<(env: AguiEnvelope) => void>();
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private broadcaster: Broadcaster | null,
    private readonly log: Logger,
    private readonly maxBytes = MAX_BROADCAST_BYTES,
  ) {}

  private blobStore: BlobStore | null = null;

  setBroadcaster(b: Broadcaster | null): void {
    this.broadcaster = b;
  }

  /** Where events over the broadcast limit go when the publisher gave no ref provider of its own. */
  setBlobStore(store: BlobStore | null): void {
    this.blobStore = store;
  }

  onEnvelope(fn: (env: AguiEnvelope) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  publish(env: AguiEnvelope, ref?: RefProvider): void {
    for (const l of this.listeners) {
      try {
        l(env);
      } catch (e) {
        this.log.warn('sse listener failed', errMessage(e));
      }
    }
    this.chain = this.chain.then(() => this.broadcast(env, ref)).catch(() => undefined);
  }

  /** Resolves when everything published so far has been handed to the broadcaster. */
  flush(): Promise<void> {
    return this.chain;
  }

  private async broadcast(env: AguiEnvelope, ref?: RefProvider): Promise<void> {
    const b = this.broadcaster;
    if (!b) return;
    try {
      let payload: AguiBroadcastPayload = env;
      if (exceedsBroadcastLimit(env, this.maxBytes)) {
        const warn = (e: unknown) => (this.log.warn('storing large event failed', errMessage(e)), null);
        let r = ref ? await ref().catch(warn) : null;
        if (!r && this.blobStore) r = await this.blobStore(env).catch(warn);
        payload = r ? { runId: env.runId, seq: env.seq, ref: r } : shrinkEnvelope(env, this.maxBytes);
      }
      await b.send(payload);
    } catch (e) {
      this.log.warn('broadcast failed', { runId: env.runId, seq: env.seq, error: errMessage(e) });
    }
  }
}

function truncateUtf8(s: string, maxBytes: number): string {
  const buf = Buffer.from(s, 'utf8');
  if (buf.length <= maxBytes) return s;
  return `${buf.subarray(0, maxBytes).toString('utf8').replace(/�$/, '')}…[잘림]`;
}

function shrinkValue(v: unknown, limit: number): unknown {
  if (typeof v === 'string') return truncateUtf8(v, limit);
  if (Array.isArray(v)) return v.map((x) => shrinkValue(x, limit));
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, shrinkValue(x, limit)]));
  }
  return v;
}

/** Last resort for events with no DB home: truncate long strings until it fits. */
export function shrinkEnvelope(env: AguiEnvelope, maxBytes: number): AguiEnvelope {
  let limit = SHRINK_STRING_BYTES;
  let cur = env;
  while (limit >= 256) {
    cur = { ...env, event: shrinkValue(env.event, limit) as AGUIEvent };
    if (!exceedsBroadcastLimit(cur, maxBytes)) return cur;
    limit = Math.floor(limit / 2);
  }
  return cur;
}

export interface RunIds {
  runId: string;
  threadId: string;
  /** The assistant message id (same as the `messages.id` row of the final answer). */
  messageId: string;
}

/**
 * Per-run event producer. Keeps the AG-UI protocol invariants (START before CONTENT, END before a
 * tool call, matching ids) so the engine adapters only say what happened.
 * One visible assistant message per run: text segments between tool calls reuse `messageId`.
 */
export interface RunEmitterOptions {
  /**
   * Coalesce streamed text / tool-argument deltas for up to this many ms into one event.
   * Every event is one Realtime broadcast message to the other devices, and engines stream a few
   * tokens per delta, so this cuts the message count several times. 0 = emit every delta at once.
   */
  coalesceMs?: number;
}

/** Flush a coalesced delta early once it grows this large (keeps broadcasts small and smooth). */
const COALESCE_MAX_CHARS = 8_000;

export class RunEmitter {
  private seq = 0;
  private textOpen = false;
  private text = '';
  private readonly openTools = new Map<string, { args: string }>();
  private finished = false;
  private readonly coalesceMs: number;
  /** Delta not yet emitted: text of the open segment, or arguments of one tool call. */
  private pending: { kind: 'text'; delta: string } | { kind: 'args'; toolCallId: string; delta: string } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly hub: EventHub,
    readonly ids: RunIds,
    opts: RunEmitterOptions = {},
  ) {
    this.coalesceMs = Math.max(0, opts.coalesceMs ?? 0);
  }

  /** Full assistant text so far (what gets persisted on RUN_FINISHED). */
  get fullText(): string {
    return this.text;
  }
  get isFinished(): boolean {
    return this.finished;
  }

  private emit(event: Record<string, unknown> & { type: EventType }, ref?: RefProvider): void {
    this.flush(); // anything coalesced goes out first, so event order never changes
    this.publish(event, ref);
  }

  private publish(event: Record<string, unknown> & { type: EventType }, ref?: RefProvider): void {
    const env = wrapEvent(this.ids.runId, this.seq++, { ...event, timestamp: Date.now() } as unknown as AGUIEvent);
    this.hub.publish(env, ref);
  }

  /** Emit the coalesced delta now (also called by the timer). */
  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    if (p.kind === 'text') this.publish({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: this.ids.messageId, delta: p.delta });
    else this.publish({ type: EventType.TOOL_CALL_ARGS, toolCallId: p.toolCallId, delta: p.delta });
  }

  private queue(next: { kind: 'text'; delta: string } | { kind: 'args'; toolCallId: string; delta: string }): void {
    if (this.coalesceMs === 0) {
      this.pending = next;
      this.flush();
      return;
    }
    const p = this.pending;
    const sameStream = p && p.kind === next.kind && (p.kind === 'text' || (next.kind === 'args' && p.toolCallId === next.toolCallId));
    if (p && sameStream) p.delta += next.delta;
    else {
      this.flush();
      this.pending = next;
    }
    if (this.pending && this.pending.delta.length >= COALESCE_MAX_CHARS) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), this.coalesceMs);
  }

  runStarted(): void {
    this.emit({ type: EventType.RUN_STARTED, threadId: this.ids.threadId, runId: this.ids.runId });
  }

  appendText(delta: string): void {
    if (!delta || this.finished) return;
    if (!this.textOpen) {
      // A new segment after tool calls: separate from the previous one.
      if (this.text.length > 0 && !this.text.endsWith('\n')) delta = `\n\n${delta}`;
      this.emit({ type: EventType.TEXT_MESSAGE_START, messageId: this.ids.messageId, role: 'assistant' });
      this.textOpen = true;
    }
    this.text += delta;
    this.queue({ kind: 'text', delta });
  }

  closeText(): void {
    if (!this.textOpen) return;
    this.textOpen = false;
    this.emit({ type: EventType.TEXT_MESSAGE_END, messageId: this.ids.messageId });
  }

  toolStart(toolCallId: string, name: string): void {
    if (this.finished || this.openTools.has(toolCallId)) return;
    this.closeText();
    this.openTools.set(toolCallId, { args: '' });
    this.emit({
      type: EventType.TOOL_CALL_START,
      toolCallId,
      toolCallName: name,
      parentMessageId: this.ids.messageId,
    });
  }

  toolArgs(toolCallId: string, delta: string): void {
    const t = this.openTools.get(toolCallId);
    if (!t || !delta) return;
    t.args += delta;
    this.queue({ kind: 'args', toolCallId, delta });
  }

  toolEnd(toolCallId: string): void {
    if (!this.openTools.has(toolCallId)) return;
    this.emit({ type: EventType.TOOL_CALL_END, toolCallId });
  }

  toolResult(toolCallId: string, content: string): void {
    if (this.finished) return;
    this.emit({
      type: EventType.TOOL_CALL_RESULT,
      messageId: `${toolCallId}:result`,
      toolCallId,
      content,
      role: 'tool',
    });
    this.openTools.delete(toolCallId);
  }

  /** Whole tool call at once (adapters whose engine only reports completed items). */
  toolCall(toolCallId: string, name: string, args: unknown, result?: string): void {
    this.toolStart(toolCallId, name);
    this.toolArgs(toolCallId, typeof args === 'string' ? args : JSON.stringify(args ?? {}));
    this.toolEnd(toolCallId);
    if (result !== undefined) this.toolResult(toolCallId, result);
  }

  /** A2UI surface snapshot. `ref` stores it in the DB when it is too big to broadcast. */
  surfaceSnapshot(
    content: { surfaceId: string; operations: unknown[]; dataModel: unknown },
    ref?: (event: Record<string, unknown>) => Promise<EventRef | null>,
  ): void {
    this.closeText();
    const event = {
      type: EventType.ACTIVITY_SNAPSHOT,
      messageId: this.ids.messageId,
      activityType: A2UI_ACTIVITY_TYPE,
      content,
      replace: true,
    } as const;
    this.emit(event, ref ? () => ref({ ...event, timestamp: Date.now() }) : undefined);
  }

  runFinished(result?: unknown): void {
    if (this.finished) return;
    this.closeText();
    this.finished = true;
    this.emit({ type: EventType.RUN_FINISHED, threadId: this.ids.threadId, runId: this.ids.runId, result });
  }

  runError(message: string, code?: string): void {
    if (this.finished) return;
    this.closeText();
    this.finished = true;
    this.emit({ type: EventType.RUN_ERROR, message, code });
  }
}

/**
 * Shared-state events (STATE_SNAPSHOT / STATE_DELTA). Every snapshot starts a new "epoch" with its own
 * runId and seq 0, so clients that join late (or after a restart) can sync from any snapshot without
 * waiting for earlier seq numbers. The current epoch is kept so a new SSE listener can replay it.
 */
export class StateEmitter {
  private seq = 0;
  private epoch = 0;
  private readonly boot = randomUUID();
  private history: AguiEnvelope[] = [];
  constructor(private readonly hub: EventHub) {}

  get runId(): string {
    return `state-${this.boot}-${this.epoch}`;
  }

  snapshot(state: unknown): AguiEnvelope {
    this.epoch++;
    this.seq = 0;
    this.history = [];
    return this.send({ type: EventType.STATE_SNAPSHOT, snapshot: state });
  }
  delta(ops: Array<{ op: 'replace' | 'add' | 'remove'; path: string; value?: unknown }>): AguiEnvelope {
    return this.send({ type: EventType.STATE_DELTA, delta: ops });
  }
  /** Snapshot + deltas of the current epoch (for a newly connected SSE client). */
  replay(): AguiEnvelope[] {
    return [...this.history];
  }
  private send(event: Record<string, unknown>): AguiEnvelope {
    const env = wrapEvent(this.runId, this.seq++, { ...event, timestamp: Date.now() } as unknown as AGUIEvent);
    this.history.push(env);
    this.hub.publish(env);
    return env;
  }
}

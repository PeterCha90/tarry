/**
 * Orders the envelopes of ONE run by `seq` (Realtime broadcast may reorder).
 *
 * - The first seq is not assumed to be 0: a run starts at its RUN_STARTED envelope (`isStart`), and a client
 *   that joins mid-run starts at the smallest seq it sees after `gapTimeoutMs`.
 * - A gap that does not fill within `gapTimeoutMs` is skipped (`onGap`) so a lost message never freezes the stream.
 * - Duplicates and already released seqs are dropped.
 */
export interface SequencerOptions<T> {
  gapTimeoutMs?: number;
  /** True for the envelope that begins the run (RUN_STARTED): releases immediately without waiting. */
  isStart?: (item: T) => boolean;
  onGap?: (expected: number, skippedTo: number) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class RunSequencer<T extends { seq: number }> {
  private next: number | null = null;
  private pending = new Map<number, T>();
  private timer: unknown = null;
  private readonly gapTimeoutMs: number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(
    private readonly release: (items: T[]) => void,
    private readonly opts: SequencerOptions<T> = {},
  ) {
    this.gapTimeoutMs = opts.gapTimeoutMs ?? 400;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  push(item: T): void {
    if (this.next !== null && item.seq < this.next) return;
    if (this.pending.has(item.seq)) return;
    this.pending.set(item.seq, item);
    if (this.next === null && this.opts.isStart?.(item)) this.next = item.seq;
    this.drain();
  }

  /** Releases everything still buffered in seq order (used on stream end / teardown). */
  flush(): void {
    this.cancelTimer();
    if (this.pending.size === 0) return;
    const items = [...this.pending.values()].sort((a, b) => a.seq - b.seq);
    this.pending.clear();
    this.next = (items[items.length - 1] as T).seq + 1;
    this.release(items);
  }

  dispose(): void {
    this.cancelTimer();
    this.pending.clear();
  }

  get nextSeq(): number | null {
    return this.next;
  }
  get pendingCount(): number {
    return this.pending.size;
  }

  private drain(): void {
    const out: T[] = [];
    if (this.next !== null) {
      for (let v = this.pending.get(this.next); v; v = this.pending.get(this.next)) {
        this.pending.delete(this.next);
        out.push(v);
        this.next++;
      }
    }
    if (out.length > 0) this.release(out);
    this.cancelTimer();
    if (this.pending.size > 0) this.timer = this.setTimer(() => this.skipGap(), this.gapTimeoutMs);
  }

  private skipGap(): void {
    this.timer = null;
    if (this.pending.size === 0) return;
    const min = Math.min(...this.pending.keys());
    if (this.next !== null) this.opts.onGap?.(this.next, min);
    this.next = min;
    this.drain();
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
  }
}

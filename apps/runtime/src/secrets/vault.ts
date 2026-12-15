import { randomUUID } from 'node:crypto';

export type GovField = 'name' | 'birthdate' | 'phone' | 'carrier' | 'captcha';
export interface SecretEntry {
  ref: string;
  method: string | null;
  fields: GovField[];
}
export type SecretWait =
  | { kind: 'submitted'; entry: SecretEntry }
  | { kind: 'cancelled' | 'timeout' | 'aborted' | 'invalid' };

const GOV_FIELDS: readonly GovField[] = ['name', 'birthdate', 'phone', 'carrier', 'captcha'];

interface Stored {
  runId: string;
  values: Partial<Record<GovField, string>>;
  submittedAt: number;
  timer: NodeJS.Timeout;
}

interface Pending {
  runId: string;
  finish: (r: SecretWait) => void;
}

/**
 * Holds identity values the user submitted, in memory only, for a short time.
 * Values are only ever returned by value(); entries carry just ref/method/fields.
 */
export class SecretVault {
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly pending = new Map<string, Pending>();
  private readonly stored = new Map<string, Stored>();

  constructor(opts: { ttlMs?: number; now?: () => number } = {}) {
    this.ttlMs = opts.ttlMs ?? 600_000;
    this.now = opts.now ?? Date.now;
  }

  wait(surfaceId: string, runId: string, timeoutMs: number, signal?: AbortSignal): Promise<SecretWait> {
    return new Promise<SecretWait>((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const finish = (result: SecretWait) => {
        if (this.pending.get(surfaceId) !== pending) return;
        this.pending.delete(surfaceId);
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(result);
      };
      const pending: Pending = { runId, finish };
      const onAbort = () => finish({ kind: 'aborted' });
      this.pending.set(surfaceId, pending);
      timer = setTimeout(() => finish({ kind: 'timeout' }), timeoutMs);
      if (signal?.aborted) finish({ kind: 'aborted' });
      else signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** True only when a waiting call consumed the submission. */
  submit(
    surfaceId: string,
    payload: { method?: string | null; values: Partial<Record<GovField, string>> },
  ): boolean {
    const p = this.pending.get(surfaceId);
    if (!p) return false;
    const values: Partial<Record<GovField, string>> = {};
    const fields: GovField[] = [];
    for (const f of GOV_FIELDS) {
      const v = payload.values?.[f];
      if (typeof v === 'string' && v !== '') {
        values[f] = v;
        fields.push(f);
      }
    }
    // A newer submitted wait for the same run replaces that run's earlier refs.
    this.wipeRun(p.runId);
    const ref = randomUUID();
    const timer = setTimeout(() => this.wipe(ref), this.ttlMs);
    timer.unref();
    this.stored.set(ref, { runId: p.runId, values, submittedAt: this.now(), timer });
    p.finish({ kind: 'submitted', entry: { ref, method: payload.method ?? null, fields } });
    return true;
  }

  /** True while a call is waiting on this card (nothing is stored or opened for a card nobody waits on). */
  isWaiting(surfaceId: string): boolean {
    return this.pending.has(surfaceId);
  }

  invalid(surfaceId: string): boolean {
    const p = this.pending.get(surfaceId);
    if (!p) return false;
    p.finish({ kind: 'invalid' });
    return true;
  }

  cancel(surfaceId: string): boolean {
    const p = this.pending.get(surfaceId);
    if (!p) return false;
    p.finish({ kind: 'cancelled' });
    return true;
  }

  value(ref: string, field: GovField): string | null {
    const s = this.stored.get(ref);
    if (!s) return null;
    if (this.now() - s.submittedAt > this.ttlMs) {
      this.wipe(ref);
      return null;
    }
    return s.values[field] ?? null;
  }

  /** The run is over: its waits end as aborted (so nothing more is stored for it), then its refs are wiped. */
  abortRun(runId: string): void {
    for (const p of [...this.pending.values()]) if (p.runId === runId) p.finish({ kind: 'aborted' });
    this.wipeRun(runId);
  }

  wipeRun(runId: string): void {
    for (const [ref, s] of [...this.stored]) if (s.runId === runId) this.wipe(ref);
  }

  wipe(ref: string): void {
    const s = this.stored.get(ref);
    if (!s) return;
    clearTimeout(s.timer);
    this.stored.delete(ref);
  }
}

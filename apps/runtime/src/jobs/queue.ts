import type { RealtimeChannel } from '@supabase/supabase-js';
import type { Json, JobKind, Language } from '@tarry/shared';
import { errMessage, type Logger } from '../log.js';
import type { Sb } from '../supabase.js';
import { verifyJob, type JobRow, type VerifyResult } from './verify.js';

export class JobFailure extends Error {
  constructor(
    message: string,
    readonly code = 'failed',
  ) {
    super(message);
    this.name = 'JobFailure';
  }
}

export interface VerifiedJob {
  job: JobRow;
  kind: JobKind;
  payload: unknown;
  deviceId: string;
}

export interface JobHandlerResult {
  result?: Json;
}

export interface JobQueueDeps {
  sb: Sb;
  userId: string;
  log: Logger;
  /** Overridable for tests. */
  verify?: (job: JobRow) => Promise<VerifyResult>;
  /** The user's language (for rejection reasons stored on the job). Default Korean. */
  language?: () => Promise<Language>;
  handle(v: VerifiedJob, signal: AbortSignal): Promise<JobHandlerResult>;
  /** Jobs that must not wait behind a running job (e.g. `confirm.approve` for a run that is waiting on it). */
  isFastLane?(job: JobRow): boolean;
  onQueueLength?(n: number): void;
  pollMs?: number;
}

/**
 * A `secure.submit` job carries a sealed identity in `action.context`. Once the job is handled or rejected,
 * replace that context with {} so the ciphertext does not stay on the row. Logs the job id only.
 */
export async function eraseSealedContext(sb: Sb, log: Logger, jobId: string, payload: unknown): Promise<void> {
  const p = payload as { action?: { action?: unknown } } | null;
  if (!p || typeof p !== 'object' || !p.action || typeof p.action !== 'object' || p.action.action !== 'secure.submit') return;
  const erased = { ...p, action: { ...p.action, context: {} } } as unknown as Json;
  const { error } = await sb.from('agent_jobs').update({ payload: erased }).eq('id', jobId);
  if (error) log.warn('could not erase a sealed submission', { id: jobId });
}

const byCreated = (a: JobRow, b: JobRow) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1);

/**
 * FIFO job queue over `agent_jobs`: drains the offline backlog on start, listens for inserts via Realtime
 * and (as a safety net) polls. Every job is signature-verified, atomically claimed (queued -> running)
 * and finished as done/failed.
 */
export class JobQueue {
  private readonly pending: JobRow[] = [];
  private readonly known = new Set<string>();
  private channel: RealtimeChannel | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private pumping = false;
  private stopped = true;
  private readonly abort = new AbortController();
  private active: Promise<void> = Promise.resolve();
  private readonly inFlight = new Set<Promise<void>>();

  constructor(private readonly d: JobQueueDeps) {}

  get length(): number {
    return this.pending.length;
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.channel = this.d.sb
      // private: the project does not allow public Realtime channels (policy: migration 0010)
      .channel(`runtime-jobs:${this.d.userId}`, { config: { private: true } })
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'agent_jobs', filter: `user_id=eq.${this.d.userId}` },
        (payload) => {
          const row = payload.new as JobRow;
          if (row.status === 'queued') this.enqueue(row);
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') void this.drain(); // catch anything inserted while (re)connecting
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') this.d.log.warn('jobs channel status', { status });
      });
    await this.drain();
    this.pollTimer = setInterval(() => void this.drain(), this.d.pollMs ?? 15_000);
    this.pollTimer.unref();
  }

  /** Stop taking jobs, abort the active one and wait for it to wind down. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.abort.abort();
    if (this.channel) await this.d.sb.removeChannel(this.channel).catch(() => undefined);
    this.channel = null;
    await Promise.allSettled([this.active, ...this.inFlight]);
  }

  /** Load queued jobs from the database (FIFO). */
  async drain(): Promise<void> {
    if (this.stopped) return;
    const { data, error } = await this.d.sb
      .from('agent_jobs')
      .select('*')
      .eq('user_id', this.d.userId)
      .eq('status', 'queued')
      .order('created_at', { ascending: true })
      .limit(200);
    if (error) {
      this.d.log.warn('job drain failed', error.message);
      return;
    }
    for (const j of data ?? []) this.enqueue(j);
  }

  enqueue(job: JobRow): void {
    if (this.stopped || this.known.has(job.id)) return;
    this.known.add(job.id);
    if (this.d.isFastLane?.(job)) {
      const p: Promise<void> = this.process(job).finally(() => this.inFlight.delete(p));
      this.inFlight.add(p);
      return;
    }
    if (this.known.size > 5000) {
      const keep = new Set([...this.known].slice(-2000));
      this.known.clear();
      for (const k of keep) this.known.add(k);
    }
    this.pending.push(job);
    this.pending.sort(byCreated);
    this.d.onQueueLength?.(this.pending.length);
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (!this.stopped) {
        const job = this.pending.shift();
        if (!job) break;
        this.d.onQueueLength?.(this.pending.length);
        this.active = this.process(job);
        await this.active;
      }
    } finally {
      this.pumping = false;
    }
  }

  /** Verify, claim and run one job. */
  private async process(job: JobRow): Promise<void> {
    let v: VerifiedJob;
    try {
      const lang = await this.d.language?.().catch(() => undefined);
      const res = await (this.d.verify ?? ((j: JobRow) => verifyJob(j, this.d.sb, this.d.userId, lang)))(job);
      if (!res.ok) {
        this.d.log.warn('job rejected', { id: job.id, code: res.code });
        await this.finish(job.id, 'failed', null, `${res.code}: ${res.message}`, 'queued');
        await eraseSealedContext(this.d.sb, this.d.log, job.id, job.payload);
        return;
      }
      v = { job, kind: res.kind, payload: res.payload, deviceId: res.deviceId };
    } catch (e) {
      this.d.log.error('job verification crashed', errMessage(e));
      await this.finish(job.id, 'failed', null, `verify_error: ${errMessage(e)}`, 'queued');
      await eraseSealedContext(this.d.sb, this.d.log, job.id, job.payload);
      return;
    }
    await this.run(v);
  }

  private async run(v: VerifiedJob): Promise<void> {
    const id = v.job.id;
    const claimed = await this.claim(id);
    if (!claimed) return; // someone else (or a cancel) got it
    try {
      const out = await this.d.handle(v, this.abort.signal);
      await this.finish(id, 'done', out.result ?? null, null, 'running');
    } catch (e) {
      const msg = e instanceof JobFailure ? e.message : errMessage(e);
      this.d.log.warn('job failed', { id, kind: v.kind, error: msg });
      await this.finish(id, 'failed', null, msg, 'running');
    }
  }

  private async claim(id: string): Promise<boolean> {
    const { data, error } = await this.d.sb
      .from('agent_jobs')
      .update({ status: 'running', started_at: new Date().toISOString() })
      .eq('id', id)
      .eq('status', 'queued')
      .select('id')
      .maybeSingle();
    if (error) {
      this.d.log.warn('job claim failed', { id, error: error.message });
      return false;
    }
    return data !== null;
  }

  private async finish(id: string, status: 'done' | 'failed', result: Json | null, error: string | null, from: 'queued' | 'running'): Promise<void> {
    const { error: e } = await this.d.sb
      .from('agent_jobs')
      .update({ status, result, error, finished_at: new Date().toISOString() })
      .eq('id', id)
      .eq('status', from);
    if (e) this.d.log.error('could not finish job', { id, status, error: e.message });
  }
}

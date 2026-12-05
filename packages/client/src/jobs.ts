import {
  parseJobPayload,
  signJob,
  type AgentJob,
  type Engine,
  type JobKind,
  type JobPayloadMap,
} from '@tarry/shared';
import { TarryError, toTarryError, unwrap } from './errors.js';
import type { ClientContext } from './types.js';
import { sleep } from './util.js';

export interface SubmitJobInput<K extends JobKind> {
  kind: K;
  payload: JobPayloadMap[K];
  conversationId?: string | null;
  /** Message the job belongs to (chat jobs). Non-chat jobs have none and are signed with message_id ''. */
  messageId?: string | null;
  engine?: Engine | null;
}

export interface JobsApi {
  /**
   * Validates the payload, signs it with this device's Ed25519 key (signJob from @tarry/shared) and inserts a
   * queued `agent_jobs` row. Requires a registered device (keyStore has secret key + deviceId).
   */
  submit<K extends JobKind>(input: SubmitJobInput<K>): Promise<AgentJob>;
  get(jobId: string): Promise<AgentJob | null>;
  /** Polls until the job is done/failed. Throws `timeout` (job stays queued, e.g. Core offline) or `job_failed`. */
  await(jobId: string, opts?: AwaitJobOptions): Promise<AgentJob>;
  /** Jobs that are queued or running (offline queue state), oldest first. */
  listPending(opts?: { conversationId?: string | null }): Promise<AgentJob[]>;
  /** Latest jobs of a conversation in any state (delivery / failure state of user messages), newest first. */
  listRecent(conversationId: string | null, limit?: number): Promise<AgentJob[]>;
}

export interface AwaitJobOptions {
  timeoutMs?: number;
  pollMs?: number;
  signal?: AbortSignal;
}

export function createJobsApi(ctx: ClientContext): JobsApi {
  const { supabase, keyStore } = ctx;

  const get = async (jobId: string): Promise<AgentJob | null> => {
    const { data, error } = await supabase.from('agent_jobs').select('*').eq('id', jobId).maybeSingle();
    if (error) throw toTarryError(error);
    return (data as unknown as AgentJob | null) ?? null;
  };

  return {
    async submit<K extends JobKind>(input: SubmitJobInput<K>) {
      const parsed = parseJobPayload(input.kind, input.payload);
      if (!parsed.ok) throw new TarryError('validation', parsed.error);
      const key = await keyStore.getDeviceKey();
      if (!key) throw new TarryError('no_device_key', 'device key missing; register or pair this device first');
      if (!key.deviceId) throw new TarryError('device_not_registered');
      const userId = await ctx.userId();
      const id = ctx.newId();
      const messageId = input.messageId ?? null;
      // the payload we sign is exactly what we store (jsonb reorders keys; canonicalJson makes that irrelevant)
      const payload = JSON.parse(JSON.stringify(parsed.payload)) as JobPayloadMap[K];
      const signature = signJob({ id, message_id: messageId ?? '', kind: input.kind, payload }, key.secretKey);
      const res = await supabase
        .from('agent_jobs')
        .insert({
          id,
          user_id: userId,
          message_id: messageId,
          conversation_id: input.conversationId ?? null,
          requested_by_device_id: key.deviceId,
          engine: input.engine ?? null,
          kind: input.kind,
          status: 'queued',
          payload: payload as never,
          signature,
        })
        .select('*')
        .single();
      return unwrap(res) as unknown as AgentJob;
    },

    get,

    async await(jobId, opts = {}) {
      const timeoutMs = opts.timeoutMs ?? 30_000;
      const pollMs = opts.pollMs ?? 700;
      const deadline = ctx.now() + timeoutMs;
      let last: AgentJob | null = null;
      for (;;) {
        if (opts.signal?.aborted) throw new TarryError('timeout', 'aborted');
        last = await get(jobId);
        if (last?.status === 'done') return last;
        if (last?.status === 'failed') throw new TarryError('job_failed', last.error ?? 'job failed', last);
        if (ctx.now() >= deadline) {
          throw new TarryError('timeout', `job ${jobId} still ${last?.status ?? 'missing'}`, last);
        }
        await sleep(Math.min(pollMs, Math.max(0, deadline - ctx.now())));
      }
    },

    async listRecent(conversationId, limit = 50) {
      let q = supabase.from('agent_jobs').select('*').eq('kind', 'chat');
      q = conversationId === null ? q.is('conversation_id', null) : q.eq('conversation_id', conversationId);
      return unwrap(await q.order('created_at', { ascending: false }).limit(limit)) as unknown as AgentJob[];
    },

    async listPending(opts) {
      let q = supabase
        .from('agent_jobs')
        .select('*')
        .in('status', ['queued', 'running'])
        .order('created_at', { ascending: true });
      if (opts?.conversationId) q = q.eq('conversation_id', opts.conversationId);
      return unwrap(await q) as unknown as AgentJob[];
    },
  };
}

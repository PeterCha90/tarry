import type { AgentJob } from '@tarry/shared';
import { isCoreOnline } from '@tarry/shared';
import { TarryError, unwrapMaybe } from './errors.js';
import type { JobsApi } from './jobs.js';
import type { ClientContext } from './types.js';
import { isPlainObject } from './util.js';
import { tr } from './messages.js';

/** One ai-memory page as shown on the 기억 screen (MEM-6). Fields the runtime does not send stay undefined. */
export interface MemoryPage {
  pagePath: string;
  title?: string;
  excerpt?: string;
  updatedAt?: string;
  project?: string;
}

export interface MemoryListResult {
  pages: MemoryPage[];
  /** Pass back as `cursor` for the next page. */
  cursor: string | null;
}

export interface MemoryApi {
  /** MEM-7: asks the Core (through `agent_jobs`, kind=memory_list) for stored memories. */
  list(opts?: { limit?: number; cursor?: string; timeoutMs?: number }): Promise<MemoryListResult>;
  search(query: string, opts?: { limit?: number; timeoutMs?: number }): Promise<MemoryPage[]>;
  /** "잊기" (kind=memory_delete). */
  delete(pagePath: string, opts?: { timeoutMs?: number }): Promise<void>;
}

/** Tolerant reader for the runtime's job `result` (`{ pages | items | results: [...] , cursor? }` or a bare array). */
export function parseMemoryResult(result: unknown): MemoryListResult {
  const arr = Array.isArray(result)
    ? result
    : isPlainObject(result)
      ? (['pages', 'items', 'results', 'memories'] as const).map((k) => result[k]).find(Array.isArray)
      : undefined;
  const pages: MemoryPage[] = [];
  for (const raw of (arr as unknown[] | undefined) ?? []) {
    if (!isPlainObject(raw)) continue;
    const pagePath = [raw.page_path, raw.pagePath, raw.path].find((v): v is string => typeof v === 'string');
    if (!pagePath) continue;
    const pick = (...keys: string[]) => keys.map((k) => raw[k]).find((v): v is string => typeof v === 'string');
    pages.push({
      pagePath,
      title: pick('title', 'name'),
      excerpt: pick('excerpt', 'snippet', 'summary', 'content'),
      updatedAt: pick('updated_at', 'updatedAt'),
      project: pick('project'),
    });
  }
  const cursor = isPlainObject(result) && typeof result.cursor === 'string' ? result.cursor : null;
  return { pages, cursor };
}

export function createMemoryApi(ctx: ClientContext, jobs: JobsApi): MemoryApi {
  const { supabase } = ctx;

  /** The 기억 screen cannot be read while the Core is offline (PRD 5.7): fail fast instead of queueing. */
  async function assertCoreOnline(): Promise<void> {
    const core = unwrapMaybe(
      await supabase.from('devices').select('last_seen_at').eq('is_core', true).is('revoked_at', null).maybeSingle(),
    ) as { last_seen_at: string | null } | null;
    if (!core || !isCoreOnline(core.last_seen_at, ctx.now())) {
      throw new TarryError('core_offline', 'Core PC is offline');
    }
  }

  async function run(kind: 'memory_list' | 'memory_search' | 'memory_delete', payload: Record<string, unknown>, timeoutMs?: number): Promise<AgentJob> {
    await assertCoreOnline();
    const job = await jobs.submit({ kind, payload: payload as never });
    return jobs.await(job.id, { timeoutMs: timeoutMs ?? 20_000 });
  }

  return {
    async list(opts = {}) {
      const job = await run(
        'memory_list',
        { ...(opts.limit ? { limit: opts.limit } : {}), ...(opts.cursor ? { cursor: opts.cursor } : {}) },
        opts.timeoutMs,
      );
      return parseMemoryResult(job.result);
    },

    async search(query, opts = {}) {
      const q = query.trim();
      if (!q) throw new TarryError('validation', tr(ctx.language(), 'searchRequired'));
      const job = await run('memory_search', { query: q, ...(opts.limit ? { limit: opts.limit } : {}) }, opts.timeoutMs);
      return parseMemoryResult(job.result).pages;
    },

    async delete(pagePath, opts = {}) {
      await run('memory_delete', { page_path: pagePath }, opts.timeoutMs);
    },
  };
}

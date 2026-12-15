import { WikiGraphSchema, WikiPageSchema, WikiSearchResultSchema, type WikiGraph, type WikiNode, type WikiPage } from '@tarry/shared';
import { TarryError } from './errors.js';
import type { JobsApi } from './jobs.js';
import { coreJobRunner } from './memory.js';
import type { ClientContext } from './types.js';
import { tr } from './messages.js';

export type { WikiGraph, WikiNode, WikiPage } from '@tarry/shared';

/**
 * The 기억 screen. The wiki lives only on the Core PC, so every call is a job the Core answers
 * (`wiki_graph`, `wiki_page`, `wiki_search`, `wiki_delete`); all throw `core_offline` when it is not reachable.
 */
export interface WikiApi {
  /** Every page and link, with sync progress. A stale wiki starts catching up in the background. */
  graph(opts?: { limit?: number; timeoutMs?: number }): Promise<WikiGraph>;
  page(id: string, opts?: { timeoutMs?: number }): Promise<WikiPage>;
  search(query: string, opts?: { limit?: number; timeoutMs?: number }): Promise<WikiNode[]>;
  /** "잊기": removes the page from the wiki (a remembered conversation is deleted; a 보관소 item is only left out). */
  forget(id: string, opts?: { timeoutMs?: number }): Promise<void>;
}

export function createWikiApi(ctx: ClientContext, jobs: JobsApi): WikiApi {
  const run = coreJobRunner(ctx, jobs);

  function parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, result: unknown): T {
    const r = schema.safeParse(result);
    if (!r.success) throw new TarryError('unknown', 'unexpected wiki result');
    return r.data;
  }

  return {
    async graph(opts = {}) {
      const job = await run('wiki_graph', opts.limit ? { limit: opts.limit } : {}, opts.timeoutMs ?? 30_000);
      return parse(WikiGraphSchema, job.result);
    },

    async page(id, opts = {}) {
      const job = await run('wiki_page', { id }, opts.timeoutMs);
      return parse(WikiPageSchema, job.result);
    },

    async search(query, opts = {}) {
      const q = query.trim();
      if (!q) throw new TarryError('validation', tr(ctx.language(), 'searchRequired'));
      const job = await run('wiki_search', { query: q, ...(opts.limit ? { limit: opts.limit } : {}) }, opts.timeoutMs);
      return parse(WikiSearchResultSchema, job.result).nodes;
    },

    async forget(id, opts = {}) {
      await run('wiki_delete', { id }, opts.timeoutMs);
    },
  };
}

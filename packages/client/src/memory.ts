import type { AgentJob } from '@tarry/shared';
import { isCoreOnline } from '@tarry/shared';
import { TarryError, unwrapMaybe } from './errors.js';
import type { JobsApi } from './jobs.js';
import type { ClientContext } from './types.js';
import { isPlainObject } from './util.js';
import { tr } from './messages.js';

export type MemoryKind = 'conversation' | 'handoff' | 'note';
export type MemoryTrust = 'operator_authored' | 'tool_result' | 'model_generated';

/** One ai-memory page as shown on the 기억 screen (MEM-6). Fields the runtime does not send stay undefined. */
export interface MemoryPage {
  pagePath: string;
  /** A readable title: the page's own, else the first sentence of its text (never the file name). */
  title?: string;
  /** Plain text (markdown marks and HTML entities removed), without the part used as the title; the model-written description when the page has one. */
  excerpt?: string;
  updatedAt?: string;
  project?: string;
  kind: MemoryKind;
  trust?: MemoryTrust;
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
    const trust = pick('trust', 'trust_class');
    pages.push({
      pagePath,
      ...titleAndExcerpt(pagePath, pick('title', 'name'), pick('description') ?? pick('excerpt', 'snippet', 'summary', 'content', 'text')),
      updatedAt: pick('updated_at', 'updatedAt'),
      project: pick('project'),
      kind: memoryKind(pagePath),
      ...(trust && TRUSTS.has(trust) ? { trust: trust as MemoryTrust } : {}),
    });
  }
  const cursor = isPlainObject(result) && typeof result.cursor === 'string' ? result.cursor : null;
  return { pages, cursor };
}

const TRUSTS = new Set(['operator_authored', 'tool_result', 'model_generated']);

/** Tarry writes conversations under `conversations/` and engine handoffs under `handoffs/`. */
export function memoryKind(pagePath: string): MemoryKind {
  const parts = pagePath.split('/');
  if (parts.includes('conversations')) return 'conversation';
  if (parts.includes('handoffs')) return 'handoff';
  return 'note';
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'" };

/** Markdown → one line of plain text for a list row. */
export function plainMemoryText(s: string): string {
  return s
    .replace(/&(amp|lt|gt|quot|apos|#39|#x27);/g, (m, k: string) => ENTITIES[k] ?? m)
    // memory_query marks the matched words
    .replace(/<\/?mark>/gi, '')
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TITLE_MAX = 80;

/**
 * Pages Tarry wrote before it gave them an `# H1` are titled with their file name (a run id). Those get the first
 * sentence of their text as the title instead, and the excerpt continues after it.
 */
function titleAndExcerpt(pagePath: string, rawTitle: string | undefined, rawExcerpt: string | undefined): { title?: string; excerpt?: string } {
  const excerpt = rawExcerpt ? plainMemoryText(rawExcerpt) : '';
  const stem = (pagePath.split('/').pop() ?? '').replace(/\.md$/i, '');
  const title = rawTitle ? plainMemoryText(rawTitle) : '';
  if (title && title !== stem && !RUN_ID.test(title)) {
    // an excerpt that repeats the title adds nothing
    const rest = excerpt.startsWith(title) ? excerpt.slice(title.length).trim() : excerpt;
    return { title, ...(rest ? { excerpt: rest } : {}) };
  }
  if (!excerpt) return {};
  const body = excerpt.replace(/^…\s*/, '');
  const sentence = (/^(.+?[.!?。？！])(\s|$)/u.exec(body)?.[1] ?? body).trim();
  if (sentence.length > TITLE_MAX) {
    // too long for a title: show its start as the title and keep the whole text below it
    return { title: `${sentence.slice(0, TITLE_MAX - 1).trimEnd()}…`, excerpt: body };
  }
  const rest = body.slice(sentence.length).trim();
  return { title: sentence, ...(rest ? { excerpt: rest } : {}) };
}

/**
 * Runs a job that only the Core PC can answer (memory, wiki). These screens cannot be read while the Core is
 * offline (PRD 5.7): fail fast instead of queueing.
 */
export function coreJobRunner(ctx: ClientContext, jobs: JobsApi) {
  const { supabase } = ctx;

  async function assertCoreOnline(): Promise<void> {
    const core = unwrapMaybe(
      await supabase.from('devices').select('last_seen_at').eq('is_core', true).is('revoked_at', null).maybeSingle(),
    ) as { last_seen_at: string | null } | null;
    if (!core || !isCoreOnline(core.last_seen_at, ctx.now())) {
      throw new TarryError('core_offline', 'Core PC is offline');
    }
  }

  return async function run<K extends CoreJobKind>(kind: K, payload: Record<string, unknown>, timeoutMs?: number): Promise<AgentJob> {
    await assertCoreOnline();
    const job = await jobs.submit({ kind, payload: payload as never });
    return jobs.await(job.id, { timeoutMs: timeoutMs ?? 20_000 });
  };
}

export type CoreJobKind = 'memory_list' | 'memory_search' | 'memory_delete' | 'wiki_graph' | 'wiki_page' | 'wiki_search' | 'wiki_delete';

export function createMemoryApi(ctx: ClientContext, jobs: JobsApi): MemoryApi {
  const run = coreJobRunner(ctx, jobs);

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

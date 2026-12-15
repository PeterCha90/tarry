import { describe, expect, it, vi } from 'vitest';
import type { AgentJob } from '@tarry/shared';
import type { JobsApi } from '../../src/jobs.js';
import { createWikiApi } from '../../src/wiki.js';
import { fakeSupabase, makeCtx } from '../helpers/fake-supabase.js';

const NOW = '2026-12-05T12:00:00.000Z';

function setup(result: unknown, lastSeen: string | null = NOW) {
  const fake = fakeSupabase((call) => (call.name === 'devices' ? { data: lastSeen ? { last_seen_at: lastSeen } : null } : undefined));
  const submit = vi.fn(async (input: { kind: string; payload: unknown }) => ({ id: 'job-1', ...input }) as unknown as AgentJob);
  const jobs = { submit, await: vi.fn(async () => ({ id: 'job-1', result }) as unknown as AgentJob) } as unknown as JobsApi;
  return { api: createWikiApi(makeCtx(fake), jobs), submit };
}

const node = { id: 'topics/태리', title: '태리', kind: 'topic', topicKind: 'project' };
const stats = { sources: 1, topics: 1, pending: 0, syncing: false, lastSyncAt: null };

describe('wiki api', () => {
  it('reads the graph through a wiki_graph job', async () => {
    const { api, submit } = setup({ nodes: [node], edges: [], stats });
    const g = await api.graph();
    expect(g.nodes[0]?.title).toBe('태리');
    expect(submit).toHaveBeenCalledWith({ kind: 'wiki_graph', payload: {} });
  });

  it('reads a page, searches and forgets', async () => {
    const page = setup({ ...node, body: '# 태리', links: [], backlinks: [{ id: 'sources/memo/1', title: '메모', kind: 'memo' }] });
    expect((await page.api.page('topics/태리')).backlinks).toHaveLength(1);
    expect(page.submit).toHaveBeenCalledWith({ kind: 'wiki_page', payload: { id: 'topics/태리' } });

    const search = setup({ nodes: [node] });
    expect(await search.api.search('  태리 ')).toHaveLength(1);
    expect(search.submit).toHaveBeenCalledWith({ kind: 'wiki_search', payload: { query: '태리' } });
    await expect(search.api.search('   ')).rejects.toMatchObject({ code: 'validation' });

    const forget = setup({ deleted: 'topics/태리' });
    await forget.api.forget('topics/태리');
    expect(forget.submit).toHaveBeenCalledWith({ kind: 'wiki_delete', payload: { id: 'topics/태리' } });
  });

  it('fails fast while the Core PC is offline, and on a result it cannot read', async () => {
    const offline = setup({ nodes: [], edges: [], stats }, null);
    await expect(offline.api.graph()).rejects.toMatchObject({ code: 'core_offline' });
    expect(offline.submit).not.toHaveBeenCalled();

    const odd = setup({ items: [] });
    await expect(odd.api.graph()).rejects.toMatchObject({ code: 'unknown' });
  });
});

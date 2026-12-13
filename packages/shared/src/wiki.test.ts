import { describe, expect, it } from 'vitest';
import { layoutWikiGraph, parseJobPayload, wikiSlug, wikiSourceId, wikiTopicId, WikiGraphSchema } from './index.js';

describe('wiki', () => {
  it('slugs keep letters of any script', () => {
    expect(wikiSlug("Peter's Place")).toBe('peter-s-place');
    expect(wikiSlug('  태리 프로젝트 ')).toBe('태리-프로젝트');
    expect(wikiSlug('!!!')).toBe('untitled');
    expect(wikiTopicId('태리')).toBe('topics/태리');
    expect(wikiSourceId('memo', 'abc')).toBe('sources/memo/abc');
  });

  it('validates wiki job payloads', () => {
    expect(parseJobPayload('wiki_graph', {}).ok).toBe(true);
    expect(parseJobPayload('wiki_page', { id: '' }).ok).toBe(false);
    expect(parseJobPayload('wiki_page', { id: 'topics/a' }).ok).toBe(true);
    expect(parseJobPayload('wiki_search', { query: '' }).ok).toBe(false);
    expect(parseJobPayload('wiki_delete', { id: 'sources/memo/1' }).ok).toBe(true);
  });

  it('parses a graph result', () => {
    const g = WikiGraphSchema.parse({
      nodes: [{ id: 'topics/a', title: 'A', kind: 'topic', topicKind: 'person' }, { id: 'sources/memo/1', title: 'm', kind: 'memo' }],
      edges: [{ from: 'sources/memo/1', to: 'topics/a' }],
      stats: { sources: 1, topics: 1, pending: 0, syncing: false, lastSyncAt: null },
    });
    expect(g.nodes).toHaveLength(2);
  });

  it('lays out a graph deterministically, linked nodes closer than unlinked ones', () => {
    const nodes = Array.from({ length: 40 }, (_, i) => ({ id: `n${i}` }));
    const edges = Array.from({ length: 9 }, (_, i) => ({ from: 'n0', to: `n${i + 1}` }));
    const a = layoutWikiGraph(nodes, edges);
    const b = layoutWikiGraph(nodes, edges);
    expect(a).toEqual(b);
    const d = (x: string, y: string) => Math.hypot(a.positions[x]!.x - a.positions[y]!.x, a.positions[x]!.y - a.positions[y]!.y);
    for (const p of Object.values(a.positions)) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    const linked = edges.map((e) => d(e.from, e.to)).reduce((s, v) => s + v, 0) / edges.length;
    const unlinked = nodes.slice(10).map((n) => d('n0', n.id)).reduce((s, v) => s + v, 0) / 30;
    expect(linked).toBeLessThan(unlinked);
    // no two nodes on top of each other
    let min = Infinity;
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) min = Math.min(min, d(`n${i}`, `n${j}`));
    expect(min).toBeGreaterThan(20);
    expect(a.bounds.maxX - a.bounds.minX).toBeLessThan(1200);
  });

  it('handles empty and single-node graphs', () => {
    expect(layoutWikiGraph([], []).positions).toEqual({});
    expect(Object.keys(layoutWikiGraph([{ id: 'x' }], []).positions)).toEqual(['x']);
  });
});

describe('wikiSlug edge cases', () => {
  it('never splits a surrogate pair when it cuts to 80 characters', () => {
    const slug = wikiSlug('𠀀'.repeat(100));
    expect(Array.from(slug)).toHaveLength(80);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(slug)).toBe(false);
    expect(slug.endsWith('𠀀')).toBe(true);
  });

  it('keeps Windows-reserved names out of file names', () => {
    for (const n of ['CON', 'nul', 'aux', 'PRN', 'com1', 'LPT9']) expect(wikiSlug(n)).toBe(`${n.toLowerCase()}-topic`);
    expect(wikiSlug('console')).toBe('console');
  });
});

// The wiki: what Tarry knows, kept on the Core PC as linked markdown pages (Karpathy's "LLM wiki" pattern).
// Raw sources (보관소 memos, journal entries, stored files, remembered conversations) each get a source page;
// the people, places, projects and ideas they mention get topic pages. Pages are graph nodes, links are edges.
import { z } from 'zod';

/** Where a source page came from. `chat` is a remembered conversation (an ai-memory page). */
export const WikiSourceKindSchema = z.enum(['memo', 'journal', 'file', 'chat']);
export type WikiSourceKind = z.infer<typeof WikiSourceKindSchema>;

export const WikiNodeKindSchema = z.enum(['memo', 'journal', 'file', 'chat', 'topic']);
export type WikiNodeKind = z.infer<typeof WikiNodeKindSchema>;

export const WikiTopicKindSchema = z.enum(['person', 'place', 'org', 'project', 'thing', 'concept']);
export type WikiTopicKind = z.infer<typeof WikiTopicKindSchema>;

/** Node id = page path without `.md`: `topics/<slug>` or `sources/<kind>/<key>`. */
export const WikiNodeSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  kind: WikiNodeKindSchema,
  /** Topic pages only. */
  topicKind: WikiTopicKindSchema.optional(),
  /** One or two plain-text sentences. */
  summary: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type WikiNode = z.infer<typeof WikiNodeSchema>;

export const WikiEdgeSchema = z.object({ from: z.string(), to: z.string() });
export type WikiEdge = z.infer<typeof WikiEdgeSchema>;

export const WikiStatsSchema = z.object({
  sources: z.number(),
  topics: z.number(),
  /** Sources not read by a model yet (new, changed, or read while no engine was available). */
  pending: z.number(),
  syncing: z.boolean(),
  lastSyncAt: z.string().nullable(),
});
export type WikiStats = z.infer<typeof WikiStatsSchema>;

/** Result of a `wiki_graph` job. */
export const WikiGraphSchema = z.object({
  nodes: z.array(WikiNodeSchema),
  edges: z.array(WikiEdgeSchema),
  stats: WikiStatsSchema,
});
export type WikiGraph = z.infer<typeof WikiGraphSchema>;

/** Result of a `wiki_page` job: the page as markdown plus its neighbours. */
export const WikiPageSchema = WikiNodeSchema.extend({
  /**
   * The page text as markdown, without what the other fields already carry: frontmatter, the title heading, the
   * summary quote and the generated link sections. Often empty for a topic page.
   */
  body: z.string(),
  links: z.array(WikiNodeSchema),
  backlinks: z.array(WikiNodeSchema),
});
export type WikiPage = z.infer<typeof WikiPageSchema>;

/** Result of a `wiki_search` job. */
export const WikiSearchResultSchema = z.object({ nodes: z.array(WikiNodeSchema) });

export const wikiTopicId = (slug: string) => `topics/${slug}`;
export const wikiSourceId = (kind: WikiSourceKind, key: string) => `sources/${kind}/${key}`;

/** "Peter's Place" -> "peter-s-place"; Korean and other letters are kept. Empty input gives "untitled". */
export function wikiSlug(name: string): string {
  const s = Array.from(
    name
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, ''),
  )
    .slice(0, 80)
    .join('')
    .replace(/-+$/g, '');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(s)) return `${s}-topic`; // reserved file names on Windows
  return s || 'untitled';
}

export interface WikiPoint {
  x: number;
  y: number;
}

export interface WikiLayout {
  positions: Record<string, WikiPoint>;
  /** Bounding box of every position. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

/**
 * Force-directed positions for the graph (Fruchterman-Reingold with a pull to the centre). Deterministic: the
 * same nodes in the same order give the same picture, so the graph does not jump between two loads.
 * O(n^2) per iteration; iterations drop as the graph grows, which keeps a 600-node graph well under a second.
 */
export function layoutWikiGraph(
  nodes: ReadonlyArray<{ id: string }>,
  edges: ReadonlyArray<WikiEdge>,
  o: { spacing?: number; iterations?: number } = {},
): WikiLayout {
  const n = nodes.length;
  const k = o.spacing ?? 60;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  // start on a sunflower spiral: evenly spread, no two nodes on the same spot
  for (let i = 0; i < n; i++) {
    const r = k * 0.6 * Math.sqrt(i + 0.5);
    const a = i * 2.399963229728653;
    xs[i] = r * Math.cos(a);
    ys[i] = r * Math.sin(a);
  }
  const index = new Map(nodes.map((nd, i) => [nd.id, i]));
  const links: Array<[number, number]> = [];
  for (const e of edges) {
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (a !== undefined && b !== undefined && a !== b) links.push([a, b]);
  }
  const iterations = o.iterations ?? (n <= 120 ? 300 : n <= 320 ? 160 : 90);
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  let temp = k * 1.5;
  const cool = temp / (iterations + 1);
  for (let it = 0; it < iterations; it++) {
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const ux = xs[i]! - xs[j]!;
        const uy = ys[i]! - ys[j]!;
        const d = Math.max(Math.hypot(ux, uy), 0.01);
        const f = (k * k) / (d * d); // repulsion k^2/d, divided by d to normalise the direction
        dx[i]! += ux * f;
        dy[i]! += uy * f;
        dx[j]! -= ux * f;
        dy[j]! -= uy * f;
      }
    }
    for (const [a, b] of links) {
      const ux = xs[a]! - xs[b]!;
      const uy = ys[a]! - ys[b]!;
      const d = Math.max(Math.hypot(ux, uy), 0.01);
      const f = d / k; // attraction d^2/k, divided by d
      dx[a]! -= ux * f;
      dy[a]! -= uy * f;
      dx[b]! += ux * f;
      dy[b]! += uy * f;
    }
    for (let i = 0; i < n; i++) {
      // pull to the centre so unlinked pages and separate clusters stay in view; at this strength the whole
      // graph settles within about `spacing * sqrt(n)` of the centre
      dx[i]! -= xs[i]!;
      dy[i]! -= ys[i]!;
      const d = Math.max(Math.hypot(dx[i]!, dy[i]!), 0.01);
      const step = Math.min(d, temp);
      xs[i]! += (dx[i]! / d) * step;
      ys[i]! += (dy[i]! / d) * step;
    }
    temp -= cool;
  }
  const positions: Record<string, WikiPoint> = {};
  const bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  for (let i = 0; i < n; i++) {
    const p = { x: Math.round(xs[i]! * 10) / 10, y: Math.round(ys[i]! * 10) / 10 };
    positions[nodes[i]!.id] = p;
    if (i === 0) Object.assign(bounds, { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y });
    else {
      bounds.minX = Math.min(bounds.minX, p.x);
      bounds.minY = Math.min(bounds.minY, p.y);
      bounds.maxX = Math.max(bounds.maxX, p.x);
      bounds.maxY = Math.max(bounds.maxY, p.y);
    }
  }
  return { positions, bounds };
}

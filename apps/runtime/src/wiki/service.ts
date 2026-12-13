// WikiService: what the job handlers, the tools and the chat prompt use. It reads the wiki's files through the store
// and never reaches the network or a model; ingest is WikiSync's business.
import type { WikiGraph, WikiNode, WikiPage, WikiStats } from '@tarry/shared';
import { errMessage, type Logger } from '../log.js';
import type { MemoryService } from '../memory/service.js';
import { lintOrphans, removeMentions, removeTopicLink } from './ingest.js';
import type { WikiSync } from './sync.js';
import { leadQuoteIndex, nodeKindOf, validWikiId, type PageEntry, type WikiStore } from './store.js';

export const DEFAULT_GRAPH_LIMIT = 600;
/** `wiki_graph` asks the sync to catch up when the wiki was last synced longer ago than this. */
const STALE_MS = 60_000;
/** Lowest score a page needs to be offered to the agent unasked. */
const MIN_CONTEXT_SCORE = 3;
const BODY_SCORED_CHARS = 6000;

export interface WikiContextItem {
  id: string;
  kind: WikiNode['kind'];
  title: string;
  summary: string;
  /** Titles of the pages it is linked with (a source's topics, a topic's sources). */
  related: string[];
}

// ---- scoring -------------------------------------------------------------------

const CJK_RUN = /[぀-ヿ㐀-鿿가-힯]+/gu;

/** Words (two letters or more) plus character bigrams of every CJK run: Korean has no spaces between a noun and its particle. */
export function wikiTokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 2) continue;
    out.add(w);
    for (const run of w.match(CJK_RUN) ?? []) {
      for (let i = 0; i + 2 <= run.length; i++) out.add(run.slice(i, i + 2));
    }
  }
  return out;
}

interface Tokenized {
  title: Set<string>;
  summary: Set<string>;
  body: Set<string>;
}

const cache = new WeakMap<PageEntry, Tokenized>();
function tokenized(e: PageEntry): Tokenized {
  let t = cache.get(e);
  if (!t) {
    t = { title: wikiTokens(e.meta.title), summary: wikiTokens(e.summary), body: wikiTokens(e.body.slice(0, BODY_SCORED_CHARS)) };
    cache.set(e, t);
  }
  return t;
}

/** Pages scored against `query` (title 5, summary 3, body 1 per matching token); tokens most pages share are ignored. */
export function scorePages(pages: PageEntry[], query: string): Array<{ page: PageEntry; score: number }> {
  const q = wikiTokens(query);
  if (q.size === 0 || pages.length === 0) return [];
  const toks = pages.map(tokenized);
  const df = new Map<string, number>();
  for (const t of toks) {
    for (const tok of q) if (t.title.has(tok) || t.summary.has(tok) || t.body.has(tok)) df.set(tok, (df.get(tok) ?? 0) + 1);
  }
  const common = (tok: string) => pages.length >= 8 && (df.get(tok) ?? 0) / pages.length > 0.5;
  const out: Array<{ page: PageEntry; score: number }> = [];
  pages.forEach((page, i) => {
    const t = toks[i]!;
    let score = 0;
    for (const tok of q) {
      if (common(tok)) continue;
      score += t.title.has(tok) ? 5 : t.summary.has(tok) ? 3 : t.body.has(tok) ? 1 : 0;
    }
    if (score > 0) out.push({ page, score });
  });
  return out.sort((a, b) => b.score - a.score || (b.page.meta.updated ?? '').localeCompare(a.page.meta.updated ?? ''));
}

// ---- helpers -------------------------------------------------------------------

export function nodeOf(e: PageEntry): WikiNode {
  return {
    id: e.meta.id,
    title: e.meta.title,
    kind: e.meta.kind,
    ...(e.meta.topicKind ? { topicKind: e.meta.topicKind } : {}),
    ...(e.summary ? { summary: e.summary } : {}),
    ...(e.meta.updated ? { updatedAt: e.meta.updated } : {}),
  };
}

/** `[[id|label]]` becomes the label (the page's title when the link has none). */
function plainLinks(body: string, titles: Map<string, string>): string {
  return body.replace(/\[\[([^\]|\n]+?)(?:\|([^\]\n]*))?\]\]/g, (_m, id: string, label?: string) => (label?.trim() ? label.trim() : (titles.get(id.trim()) ?? id.trim())));
}

/**
 * The page's own content: without the `# title` line, the `> summary` quote and the generated "관련" / "나온 곳" link
 * sections (the job result carries those as fields). A topic page has nothing left, a source page its source text.
 */
export function ownContent(body: string): string {
  const lines = body.replace(/^\s+/, '').split('\n');
  // the summary is the blockquote right after the title (an empty `>` stands in when there is none)
  const q = leadQuoteIndex(lines);
  if (q >= 0) lines.splice(q, 1);
  if (/^#[ \t]+/.test(lines[0] ?? '')) lines.shift();
  // only the LAST generated link section counts, and only when nothing but link lines follows it
  const isHead = (l: string) => /^##[ \t]+(관련|나온 곳)[ \t]*$/.test(l);
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (isHead(lines[i]!)) {
      at = i;
      break;
    }
  }
  if (at >= 0 && lines.slice(at + 1).every((l) => l.trim() === '' || /^- \[\[/.test(l))) lines.length = at;
  return lines.join('\n').trim();
}

export interface WikiServiceDeps {
  store: WikiStore;
  sync?: Pick<WikiSync, 'state' | 'requestSync'>;
  memory: Pick<MemoryService, 'deviceMemoryEnabled' | 'deletePage'>;
  log: Logger;
  now?: () => Date;
}

export class WikiService {
  constructor(private readonly d: WikiServiceDeps) {}

  /** The wiki follows the device's memory switch (`devices.memory_enabled`). */
  get enabled(): boolean {
    return this.d.memory.deviceMemoryEnabled;
  }

  /** A pass soon (debounced): a chat turn was remembered, or the graph was asked for while stale. Never throws. */
  requestSync(): void {
    try {
      this.d.sync?.requestSync();
    } catch (e) {
      this.d.log.debug('wiki sync not requested', errMessage(e));
    }
  }

  async stats(): Promise<WikiStats> {
    const all = await this.d.store.all();
    const s = this.d.sync?.state;
    const manifest = await this.d.store.loadManifest();
    return {
      sources: all.filter((p) => p.meta.kind !== 'topic').length,
      topics: all.filter((p) => p.meta.kind === 'topic').length,
      pending: s?.pending ?? 0,
      syncing: s?.syncing ?? false,
      lastSyncAt: s?.lastSyncAt ?? manifest.lastSyncAt,
    };
  }

  /** Every page and link (capped), for the knowledge graph. A stale wiki starts catching up in the background. */
  async graph(limit = DEFAULT_GRAPH_LIMIT): Promise<WikiGraph> {
    const all = await this.d.store.all();
    const stats = await this.stats();
    const last = stats.lastSyncAt ? Date.parse(stats.lastSyncAt) : 0;
    const nowMs = (this.d.now ? this.d.now() : new Date()).getTime();
    if (!stats.syncing && nowMs - last > STALE_MS) this.requestSync();

    const mentions = (e: PageEntry) => e.links.length;
    const topics = all.filter((p) => p.meta.kind === 'topic').sort((a, b) => mentions(b) - mentions(a) || a.meta.title.localeCompare(b.meta.title));
    const sources = all.filter((p) => p.meta.kind !== 'topic').sort((a, b) => (b.meta.updated ?? '').localeCompare(a.meta.updated ?? ''));
    // topics are the hubs: they get up to 60% of the cap, or whatever the sources leave over
    const topicCap = Math.max(Math.ceil(limit * 0.6), limit - sources.length);
    const picked = [...topics.slice(0, topicCap)];
    picked.push(...sources.slice(0, Math.max(0, limit - picked.length)));
    const ids = new Set(picked.map((p) => p.meta.id));
    // an edge is a source page's link to a topic page (topics list their sources back; that is the same edge)
    const edges: Array<{ from: string; to: string }> = [];
    for (const p of picked) {
      if (p.meta.kind === 'topic') continue;
      for (const to of p.links) if (ids.has(to) && to.startsWith('topics/')) edges.push({ from: p.meta.id, to });
    }
    return { nodes: picked.map(nodeOf), edges, stats };
  }

  /** One page with its neighbours; null when there is no such page. `body` is the page's own content unless `full` (the whole page text, for the agent). */
  async page(id: string, o: { full?: boolean } = {}): Promise<WikiPage | null> {
    if (!validWikiId(id)) return null;
    const e = await this.d.store.get(id);
    if (!e) return null;
    const all = await this.d.store.all();
    const byId = new Map(all.map((p) => [p.meta.id, p]));
    const titles = new Map(all.map((p) => [p.meta.id, p.meta.title]));
    const isTopic = e.meta.kind === 'topic';
    // the edge runs from a source to its topic: a source's neighbours are its topics, a topic's are its sources
    const links = isTopic ? [] : e.links.filter((l) => l.startsWith('topics/'));
    const backlinks = isTopic ? all.filter((p) => p.meta.kind !== 'topic' && p.links.includes(id)).map((p) => p.meta.id) : [];
    const node = (i: string) => byId.get(i);
    return {
      ...nodeOf(e),
      body: plainLinks(o.full ? e.body : ownContent(e.body), titles),
      links: links.flatMap((l) => node(l) ?? []).map(nodeOf),
      backlinks: backlinks.flatMap((l) => node(l) ?? []).map(nodeOf),
    };
  }

  async search(query: string, limit = 20): Promise<WikiNode[]> {
    const all = await this.d.store.all();
    return scorePages(all, query).slice(0, limit).map((s) => nodeOf(s.page));
  }

  /**
   * The best few pages for a user's message, for the prompt. Remembered conversations are left out (ai-memory's own
   * block covers those). Never throws: a wiki problem must not fail a chat turn.
   */
  async context(text: string, limit = 4): Promise<WikiContextItem[]> {
    try {
      if (!this.enabled || !text.trim()) return [];
      const all = await this.d.store.all();
      const pages = all.filter((p) => p.meta.kind !== 'chat');
      const hits = scorePages(pages, text).filter((s) => s.score >= MIN_CONTEXT_SCORE).slice(0, limit);
      const titles = new Map(all.map((p) => [p.meta.id, p.meta.title]));
      return hits.map(({ page }) => {
        const related =
          page.meta.kind === 'topic'
            ? all.filter((p) => p.meta.kind !== 'topic' && p.links.includes(page.meta.id)).map((p) => p.meta.title)
            : page.links.flatMap((l) => titles.get(l) ?? []);
        return { id: page.meta.id, kind: page.meta.kind, title: page.meta.title, summary: page.summary, related: related.slice(0, 5) };
      });
    } catch (e) {
      this.d.log.warn('wiki context failed', errMessage(e));
      return [];
    }
  }

  /**
   * "잊기". A remembered conversation also loses its ai-memory page; a 보관소 item is only left out of the wiki (the
   * item itself is the user's and stays); a topic is removed and not recreated. The id is kept so a sync skips it.
   */
  async forget(id: string): Promise<void> {
    if (!validWikiId(id)) throw new Error('invalid wiki id');
    const { store } = this.d;
    const entry = await store.get(id);
    const kind = nodeKindOf(id);
    if (kind === 'chat') {
      const origin = entry?.meta.source;
      if (origin?.startsWith('memory/')) await this.d.memory.deletePage(origin.slice('memory/'.length));
      else if (entry) throw new Error('page has no memory path');
    }
    await store.exclusive(async () => {
      const manifest = await store.loadManifest();
      if (kind === 'topic') {
        for (const b of await store.backlinks(id)) if (!b.startsWith('topics/')) await removeTopicLink(store, b, id);
        for (const s of Object.values(manifest.sources)) s.topics = s.topics.filter((t) => t !== id);
      } else {
        await removeMentions(store, id);
        delete manifest.sources[id];
      }
      await store.remove(id);
      await lintOrphans(store);
      if (!manifest.forgotten.includes(id)) manifest.forgotten.push(id);
      await store.saveManifest();
      await store.appendLog('forget', kind, entry?.meta.title ?? id);
      await store.writeIndex();
    });
  }
}

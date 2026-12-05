import { safeFetch, type SafeFetchOptions } from './fetch.js';

export interface OgMetadata {
  url: string;
  title: string | null;
  description: string | null;
  thumbnail: string | null;
  siteName: string | null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  for (let m = re.exec(tag); m; m = re.exec(tag)) {
    out[(m[1] as string).toLowerCase()] = decodeEntities((m[2] ?? m[3] ?? m[4] ?? '').trim());
  }
  return out;
}

function charsetOf(contentType: string, head: string): string {
  const fromHeader = /charset=([\w-]+)/i.exec(contentType)?.[1];
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  return (fromHeader ?? fromMeta ?? 'utf-8').toLowerCase();
}

export function decodeHtml(body: Buffer, contentType: string): string {
  const head = body.subarray(0, 4096).toString('latin1');
  const cs = charsetOf(contentType, head);
  try {
    return new TextDecoder(cs).decode(body);
  } catch {
    return body.toString('utf8');
  }
}

function clean(s: string | undefined, max: number): string | null {
  if (!s) return null;
  const t = decodeEntities(s).replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
}

function absoluteHttp(base: string, value: string | null): string | null {
  if (!value) return null;
  try {
    const u = new URL(value, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Extract OG / Twitter / <title> metadata from HTML (only the first ~1 MB is looked at). */
export function parseOgMetadata(html: string, pageUrl: string): OgMetadata {
  const headEnd = html.search(/<\/head\s*>/i);
  const head = headEnd > 0 ? html.slice(0, headEnd) : html.slice(0, 200_000);
  const meta = new Map<string, string>();
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property ?? a.name ?? '').toLowerCase();
    if (key && a.content !== undefined && !meta.has(key)) meta.set(key, a.content);
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  const title = clean(meta.get('og:title') ?? meta.get('twitter:title') ?? titleTag, 300);
  const description = clean(meta.get('og:description') ?? meta.get('twitter:description') ?? meta.get('description'), 1000);
  const image = meta.get('og:image') ?? meta.get('og:image:url') ?? meta.get('twitter:image') ?? null;
  return {
    url: pageUrl,
    title,
    description,
    thumbnail: absoluteHttp(pageUrl, image),
    siteName: clean(meta.get('og:site_name'), 100),
  };
}

/** Fetch and parse OG metadata. Never throws: failures yield an empty record (title falls back to the host). */
export async function fetchOgMetadata(url: string, opts: SafeFetchOptions = {}): Promise<OgMetadata & { ok: boolean; error?: string }> {
  try {
    const res = await safeFetch(url, { timeoutMs: 8000, maxBytes: 1_000_000, ...opts });
    if (res.status >= 400) throw new Error(`HTTP ${res.status}`);
    if (!/html|xml/i.test(res.contentType) && res.contentType !== '') {
      return { url: res.finalUrl, title: null, description: null, thumbnail: null, siteName: null, ok: true };
    }
    return { ...parseOgMetadata(decodeHtml(res.body, res.contentType), res.finalUrl), ok: true };
  } catch (e) {
    return { url, title: null, description: null, thumbnail: null, siteName: null, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

/** URLs found in free text (trailing punctuation trimmed, deduplicated, order kept). */
export function extractUrls(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(URL_RE)) {
    const url = m[0].replace(/[)\].,;:!?。、」』）]+$/u, '');
    try {
      const norm = new URL(url).toString();
      if (!out.includes(norm)) out.push(norm);
    } catch {
      /* ignore */
    }
  }
  return out;
}

/** True when the message is essentially "just links" (BM-1): little text besides the URLs. */
export function isLinkDrop(text: string): boolean {
  const urls = extractUrls(text);
  if (urls.length === 0) return false;
  const rest = text.replace(URL_RE, ' ').replace(/[\s\p{P}\p{S}]+/gu, ' ').trim();
  return rest.length <= 20 || /(저장|북마크|나중에|읽을|bookmark|save)/i.test(rest) && rest.length <= 60;
}

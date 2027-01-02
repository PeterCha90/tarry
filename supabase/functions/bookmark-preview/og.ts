// Title, description and image from a page. Ported from apps/runtime/src/net/og.ts.
// The page is hostile input and a regex cannot be interrupted by the timeout, so every scan here is linear.
import { assertAllowedUrl, parseWebUrl } from './ssrf.ts';

export interface OgFields {
  title: string | null;
  description: string | null;
  thumbnail: string | null;
}

const ENTITIES = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', ' ']]);
/** Zero-width and bidirectional controls: invisible, and able to make a title read as something else. */
const INVISIBLE = /[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]+/g;

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{1,8});/gi, (whole, e: string) => {
    if (e[0] !== '#') return ENTITIES.get(e.toLowerCase()) ?? whole;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    // half of a surrogate pair is not valid text and the database would refuse it
    const valid = code > 0 && code < 0x110000 && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : whole;
  });
}

function attrs(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of tag.matchAll(/([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const value = m[2] ?? m[3] ?? m[4];
    const name = m[1].toLowerCase();
    if (value !== undefined && !out.has(name)) out.set(name, decodeEntities(value.trim()));
  }
  return out;
}

function decodeHtml(body: Uint8Array, contentType: string): string {
  const head = new TextDecoder('latin1').decode(body.subarray(0, 4096));
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

function clean(s: string | undefined, max: number): string | null {
  // deno-lint-ignore no-control-regex
  const t = (s ?? '').replace(INVISIBLE, '').replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  // by code point, so an emoji is never cut in half
  return t ? Array.from(t.slice(0, max * 2)).slice(0, max).join('') : null;
}

/** The apps load this image themselves, so an address inside their own network is dropped too. */
function imageUrl(value: string | undefined, base: string): string | null {
  if (!value) return null;
  try {
    const u = parseWebUrl(new URL(value, base).href);
    assertAllowedUrl(u);
    return u.href;
  } catch {
    return null;
  }
}

export function parseOg(body: Uint8Array, contentType: string, pageUrl: string): OgFields {
  const html = decodeHtml(body, contentType);
  // ASCII only: toLowerCase() can change the length and shift every index
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  const headEnd = lower.indexOf('</head');
  const limit = headEnd > 0 ? headEnd : Math.min(html.length, 200_000);

  const meta = new Map<string, string>();
  let titleTag: string | undefined;
  let titleSeen = false;
  for (let i = lower.indexOf('<'); i !== -1 && i < limit; i = lower.indexOf('<', i)) {
    const isMeta = /^<meta[\s\/]/.test(lower.slice(i, i + 6));
    const isTitle = !titleSeen && /^<title[\s>]/.test(lower.slice(i, i + 7));
    if (!isMeta && !isTitle) {
      i++;
      continue;
    }
    const end = lower.indexOf('>', i);
    if (end === -1 || end >= limit) break;
    if (isMeta) {
      const a = attrs(html.slice(i + 5, end));
      const key = (a.get('property') ?? a.get('name') ?? '').toLowerCase();
      const content = a.get('content');
      if (key && content && !meta.has(key)) meta.set(key, content);
    } else {
      titleSeen = true;
      const close = lower.indexOf('</title', end);
      if (close !== -1 && close < limit) titleTag = decodeEntities(html.slice(end + 1, close));
    }
    i = end + 1;
  }

  return {
    title: clean(meta.get('og:title') ?? meta.get('twitter:title') ?? titleTag, 300),
    description: clean(meta.get('og:description') ?? meta.get('twitter:description') ?? meta.get('description'), 1000),
    thumbnail: imageUrl(meta.get('og:image') ?? meta.get('og:image:url') ?? meta.get('twitter:image'), pageUrl),
  };
}

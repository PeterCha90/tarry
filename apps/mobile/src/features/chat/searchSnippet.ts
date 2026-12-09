/** A piece of a search snippet; `match` pieces are the keyword (emphasised on screen). */
export interface SnippetPart {
  text: string;
  match: boolean;
}

/** How much text before the first match stays in the snippet (the rest is cut and replaced by "…"). */
const LEAD = 18;
/** Enough for two lines on a phone; the row's `numberOfLines` does the final cut. */
const TOTAL = 140;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The part of `text` to show for a hit: whitespace collapsed, cut a little before the first match (with "…" in front),
 * then split so every match of `keyword` (case-insensitive) is its own part.
 */
export function buildSnippet(text: string, keyword: string): SnippetPart[] {
  const flat = text.replace(/\s+/g, ' ').trim();
  const word = keyword.trim();
  if (!word) return flat ? [{ text: flat.slice(0, TOTAL), match: false }] : [];
  const re = new RegExp(escapeRegExp(word), 'gi');
  const first = flat.search(new RegExp(escapeRegExp(word), 'i'));
  const start = first > LEAD ? first - LEAD : 0;
  const shown = (start > 0 ? '…' : '') + flat.slice(start, start + TOTAL);
  const parts: SnippetPart[] = [];
  let at = 0;
  for (const m of shown.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > at) parts.push({ text: shown.slice(at, i), match: false });
    parts.push({ text: m[0], match: true });
    at = i + m[0].length;
  }
  if (at < shown.length) parts.push({ text: shown.slice(at), match: false });
  return parts;
}

const SNIPPET_LEAD = 24;
const SNIPPET_LEN = 120;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface SnippetPart {
  text: string;
  match: boolean;
}

/** About two lines of `text` cut around the first match of `keyword` (case-insensitive), split into plain and matching parts. */
export function snippetParts(text: string, keyword: string): SnippetPart[] {
  const plain = text.replace(/\s+/g, ' ').trim();
  const word = keyword.trim();
  if (!word) return plain ? [{ text: plain.slice(0, SNIPPET_LEN), match: false }] : [];
  const first = plain.search(new RegExp(escapeRegExp(word), 'i'));
  const start = first > SNIPPET_LEAD ? first - SNIPPET_LEAD : 0;
  const end = Math.min(plain.length, start + Math.max(SNIPPET_LEN, word.length + SNIPPET_LEAD));
  const cut = `${start > 0 ? '…' : ''}${plain.slice(start, end)}${end < plain.length ? '…' : ''}`;
  const parts: SnippetPart[] = [];
  let at = 0;
  for (const m of cut.matchAll(new RegExp(escapeRegExp(word), 'gi'))) {
    if (m[0].length === 0) continue;
    if (m.index > at) parts.push({ text: cut.slice(at, m.index), match: false });
    parts.push({ text: m[0], match: true });
    at = m.index + m[0].length;
  }
  if (at < cut.length) parts.push({ text: cut.slice(at), match: false });
  return parts;
}

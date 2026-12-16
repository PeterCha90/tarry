/**
 * Minimal, safe Markdown subset parser for the `Markdown` component (pure, no React).
 * Supported: headings, paragraphs, bold/italic/strike, inline code, fenced code, links
 * and bare-URL autolinks (http/https only, like the desktop's GFM renderer), ordered/unordered lists (one level of nesting by indentation), quotes, rules, tables (GFM).
 * Everything else is shown as plain text. No HTML is ever interpreted.
 */

export type Inline =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'bold' | 'italic' | 'strike'; children: Inline[] }
  | { t: 'link'; url: string; children: Inline[] };

export type Block =
  | { t: 'heading'; level: 1 | 2 | 3 | 4; inlines: Inline[] }
  | { t: 'paragraph'; inlines: Inline[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'list'; items: { ordered: boolean; index: number; indent: number; inlines: Inline[] }[] }
  | { t: 'quote'; inlines: Inline[] }
  | { t: 'rule' }
  | { t: 'table'; align: TableAlign[]; head: Inline[][]; rows: Inline[][][] };

export type TableAlign = 'left' | 'center' | 'right';

/** Links and autolinks are http(s) only, the same policy as the desktop renderer (react-markdown + GFM). */
const HTTP_URL = /^https?:\/\//i;

/**
 * GFM autolink end: drop trailing punctuation that is almost never part of the URL ("see https://x.com.")
 * and a closing paren that has no opening one inside the URL ("(https://x.com)").
 */
export function trimAutolink(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url.slice(-1);
    if (/[?!.,:;*_~'"]/.test(last)) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const open = (url.match(/\(/g) ?? []).length;
      const close = (url.match(/\)/g) ?? []).length;
      if (close > open) {
        url = url.slice(0, -1);
        continue;
      }
    }
    return url;
  }
}

interface InlineMatch {
  index: number;
  len: number;
  node: Inline;
}
interface InlineRule {
  re: RegExp;
  make: (m: RegExpExecArray) => Inline;
  /** Bare URLs: computes the match itself (the trimmed length differs from the regex match). */
  match?: (m: RegExpExecArray) => InlineMatch | null;
  autolink?: boolean;
}

const INLINE_RULES: InlineRule[] = [
  { re: /`([^`\n]+)`/, make: (m) => ({ t: 'code', text: m[1] as string }) },
  {
    re: /\[([^\]\n]+)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)/,
    make: (m) => {
      const url = m[2] as string;
      // the label never autolinks again: no link inside a link
      const children = parseInline(m[1] as string, { autolink: false });
      return HTTP_URL.test(url) ? { t: 'link', url, children } : { t: 'text', text: m[1] as string };
    },
  },
  // <https://example.com>
  { re: /<(https?:\/\/[^\s<>]+)>/i, make: (m) => ({ t: 'link', url: m[1] as string, children: [{ t: 'text', text: m[1] as string }] }), autolink: true },
  // bare https://... / www.... (GFM extended autolinks); runs before emphasis so `_` and `*` inside URLs stay put
  {
    re: /(?<![\w@./:-])(?:https?:\/\/|www\.)[^\s<]+/i,
    make: (m) => ({ t: 'text', text: m[0] }),
    autolink: true,
    match: (m) => {
      const text = trimAutolink(m[0]);
      const host = text.replace(/^https?:\/\//i, '');
      if (!/^[^/?#]*[A-Za-z0-9-]\.[A-Za-z0-9-]/.test(host)) return null; // needs a dot in the host
      const url = /^www\./i.test(text) ? `http://${text}` : text;
      return { index: m.index, len: text.length, node: { t: 'link', url, children: [{ t: 'text', text }] } };
    },
  },
  { re: /\*\*([^*\n]+?)\*\*/, make: (m) => ({ t: 'bold', children: parseInline(m[1] as string) }) },
  { re: /__([^_\n]+?)__/, make: (m) => ({ t: 'bold', children: parseInline(m[1] as string) }) },
  { re: /~~([^~\n]+?)~~/, make: (m) => ({ t: 'strike', children: parseInline(m[1] as string) }) },
  { re: /\*([^*\s][^*\n]*?)\*/, make: (m) => ({ t: 'italic', children: parseInline(m[1] as string) }) },
  { re: /(?<![A-Za-z0-9_])_([^_\s][^_\n]*?)_(?![A-Za-z0-9_])/, make: (m) => ({ t: 'italic', children: parseInline(m[1] as string) }) },
];

export function parseInline(src: string, opts: { autolink?: boolean } = {}): Inline[] {
  const autolink = opts.autolink !== false;
  const out: Inline[] = [];
  let rest = src;
  while (rest.length > 0) {
    let best: InlineMatch | null = null;
    for (const rule of INLINE_RULES) {
      if (rule.autolink && !autolink) continue;
      const hit = firstMatch(rule, rest);
      if (hit && (best === null || hit.index < best.index)) best = hit;
    }
    if (!best) {
      out.push({ t: 'text', text: rest });
      break;
    }
    if (best.index > 0) out.push({ t: 'text', text: rest.slice(0, best.index) });
    out.push(best.node);
    rest = rest.slice(best.index + best.len);
  }
  return mergeText(out);
}

/** First accepted match of `rule` in `src`; a rejected bare-URL candidate does not hide a later one. */
function firstMatch(rule: InlineRule, src: string): InlineMatch | null {
  let offset = 0;
  while (offset < src.length) {
    const m = rule.re.exec(src.slice(offset));
    if (!m) return null;
    if (!rule.match) return { index: offset + m.index, len: m[0].length, node: rule.make(m) };
    const hit = rule.match(m);
    if (hit) return { ...hit, index: offset + hit.index };
    offset += m.index + m[0].length;
  }
  return null;
}

/** Adjacent text nodes (left by a rejected autolink candidate) become one. */
function mergeText(nodes: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (n.t === 'text' && prev?.t === 'text') out[out.length - 1] = { t: 'text', text: prev.text + n.text };
    else out.push(n);
  }
  return out;
}

const FENCE = /^\s*```\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,4})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const UL = /^(\s*)[-*+]\s+(.*)$/;
const OL = /^(\s*)(\d+)[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;

const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/** The cells of one table line. A `|` written as `\|` is text; the outer ones are optional. */
function tableCells(line: string): string[] {
  const cells = line
    .trim()
    .replace(/^\|/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|'));
  // what is after the closing `|` is not a cell
  if (cells.length > 1 && cells.at(-1) === '') cells.pop();
  return cells;
}

/** A table starting at `lines[at]` (names, then a line of dashes with as many columns), and the line after it. */
function tableAt(lines: string[], at: number): { block: Extract<Block, { t: 'table' }>; next: number } | null {
  const rule = lines[at + 1];
  if (rule === undefined || !lines[at]!.includes('|') || !rule.includes('|') || !TABLE_RULE.test(rule)) return null;
  const head = tableCells(lines[at]!);
  const marks = tableCells(rule);
  if (head.length !== marks.length) return null;
  const cell = (text: string) => parseInline(text.replace(/<br\s*\/?>/gi, '\n'));
  const rows: Inline[][][] = [];
  let next = at + 2;
  for (; next < lines.length; next++) {
    const line = lines[next]!;
    if (line.trim() === '' || FENCE.test(line) || HEADING.test(line) || QUOTE.test(line) || !line.includes('|')) break;
    const cells = tableCells(line);
    rows.push(head.map((_, i) => cell(cells[i] ?? '')));
  }
  const align = marks.map((m): TableAlign => (m.endsWith(':') ? (m.startsWith(':') ? 'center' : 'right') : 'left'));
  return { block: { t: 'table', align, head: head.map(cell), rows }, next };
}

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: Extract<Block, { t: 'list' }> | null = null;
  let quote: string[] = [];

  const flushPara = () => {
    if (para.length) blocks.push({ t: 'paragraph', inlines: parseInline(para.join('\n')) });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(list);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) blocks.push({ t: 'quote', inlines: parseInline(quote.join('\n')) });
    quote = [];
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushQuote();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const fence = FENCE.exec(line);
    if (fence) {
      flushAll();
      const body: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i] as string)) {
        body.push(lines[i] as string);
        i++;
      }
      blocks.push({ t: 'code', lang: fence[1] ?? '', text: body.join('\n') });
      continue;
    }
    if (line.trim() === '') {
      flushAll();
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flushAll();
      blocks.push({ t: 'heading', level: (h[1] as string).length as 1 | 2 | 3 | 4, inlines: parseInline(h[2] as string) });
      continue;
    }
    const table = tableAt(lines, i);
    if (table) {
      flushAll();
      blocks.push(table.block);
      i = table.next - 1;
      continue;
    }
    if (RULE.test(line)) {
      flushAll();
      blocks.push({ t: 'rule' });
      continue;
    }
    const q = QUOTE.exec(line);
    if (q) {
      flushPara();
      flushList();
      quote.push(q[1] as string);
      continue;
    }
    const ul = UL.exec(line);
    const ol = ul ? null : OL.exec(line);
    if (ul || ol) {
      flushPara();
      flushQuote();
      if (!list) list = { t: 'list', items: [] };
      const indent = Math.floor(((ul ? ul[1] : ol?.[1]) ?? '').replace(/\t/g, '  ').length / 2);
      list.items.push({
        ordered: !!ol,
        index: ol ? Number(ol[2]) : 0,
        indent: Math.min(indent, 3),
        inlines: parseInline((ul ? ul[2] : ol?.[3]) as string),
      });
      continue;
    }
    flushList();
    flushQuote();
    para.push(line);
  }
  flushAll();
  return blocks;
}

/** Links become their text; runs of white space (line breaks too) become one space. */
function previewInlines(nodes: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const n of nodes) {
    if (n.t === 'text' || n.t === 'code') out.push({ t: n.t, text: n.text.replace(/\s+/g, ' ') });
    else if (n.t === 'link') out.push(...previewInlines(n.children));
    else out.push({ t: n.t, children: previewInlines(n.children) });
  }
  return out;
}

/**
 * A whole Markdown text as one run of inline nodes, for a one- or two-line preview (the quote of a bubble).
 * Blocks are joined with a space, a heading is bold, a list item gets its bullet or number, links become their
 * text and nothing is pressable. Rules are dropped.
 */
export function markdownPreview(src: string): Inline[] {
  const out: Inline[] = [];
  const add = (nodes: Inline[]) => {
    if (nodes.length === 0) return;
    if (out.length) out.push({ t: 'text', text: ' ' });
    out.push(...nodes);
  };
  for (const b of parseMarkdown(src)) {
    if (b.t === 'heading') add([{ t: 'bold', children: previewInlines(b.inlines) }]);
    else if (b.t === 'paragraph' || b.t === 'quote') add(previewInlines(b.inlines));
    else if (b.t === 'code') add(b.text.trim() ? [{ t: 'code', text: b.text.trim().replace(/\s+/g, ' ') }] : []);
    else if (b.t === 'table') {
      for (const row of [b.head, ...b.rows]) for (const c of row) add(previewInlines(c));
    } else if (b.t === 'list') for (const it of b.items) add([{ t: 'text', text: it.ordered ? `${it.index}. ` : '• ' }, ...previewInlines(it.inlines)]);
  }
  return mergeText(out);
}

/** The text of inline nodes with no marks at all (for a screen reader label, or a plain cut). */
export function inlinePlainText(nodes: Inline[]): string {
  return nodes.map((n) => (n.t === 'text' || n.t === 'code' ? n.text : inlinePlainText(n.children))).join('');
}

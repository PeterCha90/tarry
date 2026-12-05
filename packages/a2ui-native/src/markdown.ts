/**
 * Minimal, safe Markdown subset parser for the `Markdown` component (pure, no React).
 * Supported: headings, paragraphs, bold/italic/strike, inline code, fenced code, links
 * (https only), ordered/unordered lists (one level of nesting by indentation), quotes, rules.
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
  | { t: 'rule' };

const INLINE_RULES: { re: RegExp; make: (m: RegExpExecArray) => Inline }[] = [
  { re: /`([^`\n]+)`/, make: (m) => ({ t: 'code', text: m[1] as string }) },
  {
    re: /\[([^\]\n]+)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)/,
    make: (m) => {
      const url = m[2] as string;
      const children = parseInline(m[1] as string);
      return /^https:\/\//i.test(url) ? { t: 'link', url, children } : { t: 'text', text: m[1] as string };
    },
  },
  { re: /\*\*([^*\n]+?)\*\*/, make: (m) => ({ t: 'bold', children: parseInline(m[1] as string) }) },
  { re: /__([^_\n]+?)__/, make: (m) => ({ t: 'bold', children: parseInline(m[1] as string) }) },
  { re: /~~([^~\n]+?)~~/, make: (m) => ({ t: 'strike', children: parseInline(m[1] as string) }) },
  { re: /\*([^*\s][^*\n]*?)\*/, make: (m) => ({ t: 'italic', children: parseInline(m[1] as string) }) },
  { re: /(?<![A-Za-z0-9_])_([^_\s][^_\n]*?)_(?![A-Za-z0-9_])/, make: (m) => ({ t: 'italic', children: parseInline(m[1] as string) }) },
];

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let rest = src;
  while (rest.length > 0) {
    let best: { index: number; len: number; node: Inline } | null = null;
    for (const rule of INLINE_RULES) {
      const m = rule.re.exec(rest);
      if (m && (best === null || m.index < best.index)) {
        best = { index: m.index, len: m[0].length, node: rule.make(m) };
      }
    }
    if (!best) {
      out.push({ t: 'text', text: rest });
      break;
    }
    if (best.index > 0) out.push({ t: 'text', text: rest.slice(0, best.index) });
    out.push(best.node);
    rest = rest.slice(best.index + best.len);
  }
  return out;
}

const FENCE = /^\s*```\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,4})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const UL = /^(\s*)[-*+]\s+(.*)$/;
const OL = /^(\s*)(\d+)[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;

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

/**
 * remark plugin: bold that CommonMark leaves as literal `**`.
 *
 * CommonMark only takes `**` as a closer when it is "right-flanking": with punctuation before it, the character
 * after it must be whitespace or punctuation. Korean (and Japanese / Chinese) attach the next word directly, so
 * "**80%**로", '**"안녕"**이라고' and "**괄호(예시)**입니다" come out with the asterisks showing. The same holds
 * for an opener that follows a letter and is followed by punctuation ("가격은**(약 3만 원)**입니다").
 *
 * This runs after parsing and pairs the `**` that are still sitting in text nodes: an opener must be followed by a
 * non-space, a closer preceded by a non-space, both in the same parent. Code never reaches it (code is not a text
 * node), and a text node the author wrote with escapes ("\*\*") is left as written.
 * The mobile renderer (@tarry/a2ui-native) pairs `**` the same simple way, so both now agree.
 */

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

type Item = { kind: 'text'; value: string } | { kind: 'mark' } | { kind: 'node'; node: MdNode };

/** exactly two asterisks: longer runs are something else and stay literal */
const MARK = /(?<!\*)\*\*(?!\*)/;
const WS = /\s/;

function itemsOf(children: MdNode[], source: string): Item[] {
  const items: Item[] = [];
  for (const child of children) {
    if (child.type !== 'text' || typeof child.value !== 'string' || !child.value.includes('**')) {
      items.push({ kind: 'node', node: child });
      continue;
    }
    // what the author typed differs from the text (escapes, entities): those asterisks are meant literally
    const from = child.position?.start.offset;
    const to = child.position?.end.offset;
    if (from === undefined || to === undefined || source.slice(from, to) !== child.value) {
      items.push({ kind: 'node', node: child });
      continue;
    }
    let rest = child.value;
    for (let m = MARK.exec(rest); m; m = MARK.exec(rest)) {
      if (m.index > 0) items.push({ kind: 'text', value: rest.slice(0, m.index) });
      items.push({ kind: 'mark' });
      rest = rest.slice(m.index + 2);
    }
    if (rest) items.push({ kind: 'text', value: rest });
  }
  return items;
}

const startsTight = (it: Item | undefined) => !!it && (it.kind === 'node' || (it.kind === 'text' && !WS.test(it.value[0]!)));
const endsTight = (it: Item | undefined) => !!it && (it.kind === 'node' || (it.kind === 'text' && !WS.test(it.value.at(-1)!)));

function toNodes(items: Item[]): MdNode[] {
  const out: MdNode[] = [];
  for (const it of items) {
    if (it.kind === 'node') {
      out.push(it.node);
      continue;
    }
    const value = it.kind === 'mark' ? '**' : it.value;
    const last = out.at(-1);
    // only merge into text this function made (no position): parsed nodes keep their identity
    if (last && last.type === 'text' && !last.position) last.value = (last.value ?? '') + value;
    else out.push({ type: 'text', value });
  }
  return out;
}

function pair(children: MdNode[], source: string): MdNode[] {
  const items = itemsOf(children, source);
  if (!items.some((it) => it.kind === 'mark')) return children;
  const out: Item[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    if (it.kind !== 'mark' || !startsTight(items[i + 1])) {
      out.push(it);
      continue;
    }
    let close = -1;
    for (let j = i + 2; j < items.length; j++) {
      if (items[j]!.kind === 'mark' && endsTight(items[j - 1])) {
        close = j;
        break;
      }
    }
    if (close < 0) {
      out.push(it);
      continue;
    }
    out.push({ kind: 'node', node: { type: 'strong', children: toNodes(items.slice(i + 1, close)) } });
    i = close;
  }
  return toNodes(out);
}

function walk(node: MdNode, source: string): void {
  if (!node.children) return;
  for (const child of node.children) walk(child, source);
  node.children = pair(node.children, source);
}

export function remarkLooseStrong() {
  return (tree: MdNode, file: { value?: unknown }): void => {
    walk(tree, typeof file.value === 'string' ? file.value : String(file.value ?? ''));
  };
}

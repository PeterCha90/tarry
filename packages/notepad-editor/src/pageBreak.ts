// "The next page starts here": put in with Cmd+Enter (Ctrl+Enter), and followed by the PDF. Saved as the HTML that
// printing Markdown tools understand; every other reader shows nothing.
import { Node, type Editor } from '@tiptap/core';
import type { NodeType, ResolvedPos } from '@tiptap/pm/model';
import { NodeSelection, Selection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { canSplit } from '@tiptap/pm/transform';

export const PAGE_BREAK_HTML = '<div style="break-after: page"></div>';

/** Blocks that can go on over the page. A table, a toggle, a quote or code is left whole: the page starts after it. */
const SPLITS = new Set(['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList']);

/** Where to cut the top block around the caret, and how many levels deep: between two list items rather than inside one. */
function splitPoints($pos: ResolvedPos): { pos: number; depth: number }[] {
  let { pos, depth } = $pos;
  if (pos === $pos.start(depth)) while (depth > 1 && pos === $pos.start(depth)) pos = $pos.before(depth--);
  else while (depth > 1 && pos === $pos.end(depth)) pos = $pos.after(depth--);
  const points = [{ pos, depth }];
  // a nested list cannot be cut in two: then after the whole outer item
  if ($pos.depth > 2 && $pos.after(2) < $pos.end(1)) points.push({ pos: $pos.after(2), depth: 1 });
  return points;
}

function breakPage(state: EditorState, type: NodeType): Transaction {
  const { tr, doc, selection } = state;
  const paragraph = state.schema.nodes.paragraph!;
  const finish = (next: number) => tr.setSelection(Selection.near(tr.doc.resolve(next), 1)).scrollIntoView();
  const $pos = selection.$to;
  const after = (end: number) => finish(tr.insert(end, [type.create(), paragraph.create()]).mapping.map(end, -1) + 1);
  // a line or another page break is selected
  if ($pos.depth === 0) return after($pos.pos);

  const block = $pos.node(1);
  const start = $pos.before(1);
  const end = $pos.after(1);
  if (!SPLITS.has(block.type.name) || selection instanceof NodeSelection) return after(end);
  if ($pos.pos - $pos.depth === start) return finish(tr.insert(start, type.create()).mapping.map($pos.pos));
  if ($pos.pos + $pos.depth === end) return after(end);
  const at = splitPoints($pos).find(({ pos, depth }) => canSplit(doc, pos, depth));
  if (!at) return after(end);
  tr.split(at.pos, at.depth);
  const next = at.pos + at.depth;
  if (block.type.name === 'orderedList') {
    // the numbers go on
    tr.setNodeAttribute(next, 'start', Number(block.attrs.start ?? 1) + tr.doc.nodeAt(start)!.childCount);
  }
  tr.insert(next, type.create());
  return finish(next + 1);
}

/** Starts a new page at the caret and goes there. */
export function insertPageBreak(editor: Editor): boolean {
  const type = editor.schema.nodes.pageBreak;
  // on a toggle's title the keys fold it
  if (!type || !editor.isEditable || editor.state.selection.$from.parent.type.name === 'toggleTitle') return false;
  editor.view.dispatch(breakPage(editor.state, type));
  return true;
}

export const PageBreak = Node.create<{ label: () => string }>({
  name: 'pageBreak',
  // top level only, see the document in extensions.ts; before the hard break and the code block, which have the same keys
  priority: 1000,
  group: 'page',
  atom: true,
  selectable: true,

  addOptions() {
    return { label: () => '' };
  },

  parseHTML() {
    return [{ tag: 'div', priority: 60, getAttrs: (el) => (/break-after:\s*(page|always)/i.test(el.getAttribute('style') ?? '') ? null : false) }];
  },
  renderHTML() {
    return ['div', { style: 'break-after: page' }];
  },
  renderMarkdown: () => PAGE_BREAK_HTML,

  addKeyboardShortcuts() {
    return {
      'Mod-Enter': () => insertPageBreak(this.editor),
      // at the start of the page: back to the one before
      Backspace: () => {
        const { $from, empty } = this.editor.state.selection;
        if (!empty || $from.depth !== 1 || $from.parentOffset > 0) return false;
        const start = $from.before(1);
        const before = this.editor.state.doc.resolve(start).nodeBefore;
        if (before?.type !== this.type) return false;
        this.editor.view.dispatch(this.editor.state.tr.delete(start - before.nodeSize, start).scrollIntoView());
        return true;
      },
    };
  },

  addNodeView() {
    return () => {
      const dom = document.createElement('div');
      dom.className = 'np-page-break';
      dom.dataset.label = this.options.label();
      // its height, the rest of the page, is set by pageGuides.ts
      return { dom, ignoreMutation: () => true };
    };
  },
});

// 접기: a title that folds the blocks under it. Typed as `> ` at the start of a line.
//
// Saved the way Obsidian writes a foldable callout, so a reader that does not know it still shows a quote with
// everything in it, and nothing is lost:
//   > [!toggle]- Title      (`-` folded, `+` open)
//   > first block
//   >
//   > second block
import { InputRule, Node, type Editor, type JSONContent, type MarkdownToken } from '@tiptap/core';
import { Fragment, type Node as PMNode, type NodeType, type ResolvedPos } from '@tiptap/pm/model';
import { Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';

/**
 * The first line of a saved toggle, then every quoted line under it. The backslashes are what an app version from
 * before toggles may have written when it saved the note as a plain quote.
 */
const TOGGLE = /^ {0,3}>[ \t]?\\?\[!toggle\\?\](\\?[+-])?[ \t]*([^\n]*)(?:\n|$)((?: {0,3}>[^\n]*(?:\n|$))*)/i;

export interface ToggleOptions {
  /** Shown in an empty title. Read when the toggle is drawn, so the host may set it later. */
  titlePlaceholder: () => string;
  /** Spoken name of the arrow. */
  buttonLabel: () => string;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    toggle: {
      /** Turns the line the caret is on into a toggle, or the toggle the caret is in back into plain blocks. */
      toggleToggle: () => ReturnType;
    };
  }
}

/** Depth of the innermost toggle around `$pos`, or 0. */
const toggleDepth = ($pos: ResolvedPos): number => {
  for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).type.name === 'toggle') return d;
  return 0;
};

/** A title holds text only: the line is cut at the first picture or line break, and the rest opens the body. */
function splitLine(content: Fragment): { title: Fragment; rest: Fragment } {
  let at = 0;
  let cut = -1;
  content.forEach((child, offset) => {
    if (cut < 0 && !child.isText) cut = offset;
    at = offset + child.nodeSize;
  });
  if (cut < 0) return { title: content, rest: Fragment.empty };
  const lineBreak = content.cut(cut).firstChild?.type.name === 'hardBreak';
  return { title: content.cut(0, cut), rest: content.cut(lineBreak ? cut + 1 : cut, at) };
}

/** Replaces the paragraph or heading around `pos` with an open toggle named by its text. False where a toggle cannot stand. */
function wrapLine(tr: Transaction, pos: number): boolean {
  const $pos = tr.doc.resolve(pos);
  const { toggle, toggleTitle, paragraph, heading } = tr.doc.type.schema.nodes;
  if (!toggle || !toggleTitle || !paragraph || $pos.depth === 0) return false;
  if ($pos.parent.type !== paragraph && $pos.parent.type !== heading) return false;
  const index = $pos.index(-1);
  if (!$pos.node(-1).canReplaceWith(index, index + 1, toggle)) return false;
  const { title, rest } = splitLine($pos.parent.content);
  const start = $pos.before();
  const offset = Math.min($pos.parentOffset, title.size);
  tr.replaceWith(start, $pos.after(), toggle.create({ open: true }, [toggleTitle.create(null, title), paragraph.create(null, rest)]));
  tr.setSelection(TextSelection.create(tr.doc, start + 2 + offset));
  return true;
}

/** Opens an empty toggle under the whole block `$pos` is in, for lines that cannot become one, such as a list item. */
function insertBelow(tr: Transaction, $pos: ResolvedPos): boolean {
  const { toggle, toggleTitle, paragraph } = tr.doc.type.schema.nodes;
  if (!toggle || !toggleTitle || !paragraph || $pos.depth === 0) return false;
  const at = $pos.after(1);
  tr.insert(at, toggle.create({ open: true }, [toggleTitle.create(), paragraph.create()]));
  tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView();
  return true;
}

/** Puts the toggle at `depth` around `$pos` back to plain blocks, the title as a paragraph. */
function unwrap(tr: Transaction, $pos: ResolvedPos, depth: number): boolean {
  const node = $pos.node(depth);
  const paragraph = tr.doc.type.schema.nodes.paragraph;
  if (!paragraph || !node.firstChild) return false;
  const start = $pos.before(depth);
  const blocks: PMNode[] = [];
  node.forEach((child, _offset, i) => blocks.push(i === 0 ? paragraph.create(null, child.content) : child));
  tr.replaceWith(start, $pos.after(depth), blocks);
  // one token (the toggle's own opening) is gone in front of the caret
  tr.setSelection(Selection.near(tr.doc.resolve(Math.max(0, $pos.pos - 1))));
  return true;
}

/** Folds or unfolds the toggle at `pos`. Not an undo step: it changes what is shown, not what is written. */
export function setToggleOpen(state: EditorState, pos: number, open: boolean): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'toggle' || node.attrs.open === open) return null;
  const tr = state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, open }).setMeta('addToHistory', false);
  const titleEnd = pos + 1 + (node.firstChild?.nodeSize ?? 2) - 1;
  if (open && node.childCount === 1) {
    // nothing inside yet: give it a line to write on
    const line = state.schema.nodes.paragraph?.create();
    if (line) tr.insert(titleEnd + 1, line);
  }
  if (!open) {
    // a caret left in the folded part would type where nobody sees it
    const { from, to } = state.selection;
    const inside = (p: number) => p > titleEnd && p < pos + node.nodeSize;
    if (inside(from) || inside(to)) tr.setSelection(TextSelection.create(tr.doc, titleEnd));
  }
  return tr;
}

const isEmptyParagraph = (node: PMNode | null | undefined): boolean => node?.type.name === 'paragraph' && node.content.size === 0;

/** Enter in a title. */
function enterInTitle(editor: Editor): boolean {
  return editor.commands.command(({ state, tr, dispatch }) => {
    if (state.selection.$from.parent.type.name !== 'toggleTitle' || !state.selection.$from.sameParent(state.selection.$to)) return false;
    if (!dispatch) return true;
    tr.deleteSelection();
    const $from = tr.doc.resolve(tr.selection.from);
    const depth = $from.depth - 1;
    const toggle = $from.node(depth);
    const title = $from.parent;
    const paragraph = state.schema.nodes.paragraph as NodeType;
    if (title.content.size === 0 && (toggle.childCount === 1 || (toggle.childCount === 2 && isEmptyParagraph(toggle.child(1))))) {
      // an empty toggle: Enter leaves it, as in a list
      const start = $from.before(depth);
      tr.replaceWith(start, $from.after(depth), paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, start + 1));
    } else if ($from.parentOffset === 0 && title.content.size > 0) {
      tr.insert($from.before(depth), paragraph.create());
    } else {
      const after = title.content.cut($from.parentOffset);
      const open = toggle.attrs.open as boolean;
      if (open && after.size === 0 && toggle.childCount > 1 && isEmptyParagraph(toggle.child(1))) {
        tr.setSelection(TextSelection.create(tr.doc, $from.after() + 1));
      } else {
        // open: the next line inside; folded: the line below, since the inside is out of sight
        const at = open ? $from.after() : $from.after(depth);
        tr.insert(at, paragraph.create(null, after));
        tr.setSelection(TextSelection.create(tr.doc, at + 1));
        if (after.size > 0) tr.delete($from.pos, $from.end());
      }
    }
    tr.scrollIntoView();
    return true;
  });
}

function backspace(editor: Editor): boolean {
  return editor.commands.command(({ state, tr, dispatch }) => {
    const { $from, empty } = state.selection;
    if (!empty || $from.parentOffset !== 0 || !$from.parent.isTextblock) return false;
    if ($from.parent.type.name === 'toggleTitle') {
      if (dispatch) unwrap(tr, $from, $from.depth - 1);
      return true;
    }
    // the line under a folded toggle must not be joined into the part that is out of sight
    const index = $from.index(-1);
    const before = index > 0 ? $from.node(-1).child(index - 1) : null;
    if (before?.type.name !== 'toggle' || before.attrs.open) return false;
    if (!dispatch) return true;
    const pos = $from.before() - before.nodeSize;
    if (isEmptyParagraph($from.parent)) {
      tr.delete($from.before(), $from.after());
      tr.setSelection(TextSelection.create(tr.doc, pos + 1 + (before.firstChild?.nodeSize ?? 2) - 1));
    } else {
      tr.setNodeMarkup(pos, undefined, { ...before.attrs, open: true });
    }
    return true;
  });
}

/** Left or right across the hidden part of a folded toggle: from the end of its title to the line below, and back. */
function stepOver(editor: Editor, dir: 1 | -1): boolean {
  const { state, view } = editor;
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock) return false;
  let target: Selection | null = null;
  if (dir === 1) {
    if ($from.parent.type.name !== 'toggleTitle' || $from.parentOffset < $from.parent.content.size || $from.node(-1).attrs.open) return false;
    target = Selection.findFrom(state.doc.resolve($from.after(-1)), 1);
  } else {
    if ($from.parentOffset > 0) return false;
    const index = $from.index(-1);
    const before = index > 0 ? $from.node(-1).child(index - 1) : null;
    if (before?.type.name !== 'toggle' || before.attrs.open) return false;
    target = TextSelection.create(state.doc, $from.before() - before.nodeSize + (before.firstChild?.nodeSize ?? 2));
  }
  if (target) view.dispatch(state.tr.setSelection(target).scrollIntoView());
  return true;
}

export const ToggleTitle = Node.create({
  name: 'toggleTitle',
  content: 'text*',
  defining: true,
  selectable: false,
  parseHTML: () => [{ tag: 'div[data-type="toggle-title"]' }],
  renderHTML: () => ['div', { 'data-type': 'toggle-title', class: 'np-toggle-title' }, 0],
  renderMarkdown: (node, h) => h.renderChildren(node.content ?? []),
});

export const Toggle = Node.create<ToggleOptions>({
  name: 'toggle',
  group: 'block',
  content: 'toggleTitle block*',
  defining: true,
  // before the list and paragraph keys, which would split or join a title like any other line
  priority: 1000,

  addOptions() {
    return { titlePlaceholder: () => 'Toggle', buttonLabel: () => 'Show or hide' };
  },

  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-open') !== 'false',
        renderHTML: (attrs) => ({ 'data-open': String(attrs.open) }),
      },
    };
  },

  parseHTML: () => [{ tag: 'div[data-type="toggle"]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-type': 'toggle' }, 0],

  markdownTokenizer: {
    name: 'toggle',
    level: 'block',
    start: (src) => src.search(/^ {0,3}>[ \t]?\\?\[!toggle\\?\]/im),
    tokenize(src, _tokens, lexer) {
      const m = TOGGLE.exec(src);
      if (!m) return undefined;
      const body = (m[3] ?? '').replace(/^ {0,3}>[ \t]?/gm, '');
      return {
        type: 'toggle',
        raw: m[0],
        open: !m[1]?.endsWith('-'),
        titleTokens: lexer.inlineTokens((m[2] ?? '').trim()),
        tokens: body.trim() === '' ? [] : lexer.blockTokens(body),
      } as MarkdownToken;
    },
  },

  parseMarkdown(token, h) {
    const { open, titleTokens } = token as { open?: boolean; titleTokens?: MarkdownToken[] };
    const line = h.parseInline(titleTokens ?? []);
    // text only in a title; a picture written there by hand moves to the first line inside
    const cut = line.findIndex((n: JSONContent) => n.type !== 'text');
    const title = cut < 0 ? line : line.slice(0, cut);
    const rest = cut < 0 ? [] : line.slice(cut);
    const blocks = (h.parseBlockChildren ?? h.parseChildren)(token.tokens ?? []);
    return h.createNode('toggle', { open: open !== false }, [h.createNode('toggleTitle', undefined, title), ...(rest.length ? [h.createNode('paragraph', undefined, rest)] : []), ...blocks]);
  },

  renderMarkdown(node, h) {
    const [title, ...body] = node.content ?? [];
    const first = `> [!toggle]${node.attrs?.open === false ? '-' : '+'} ${title ? h.renderChildren([title]) : ''}`.trimEnd();
    const blocks = body.map((child, i) => h.renderChild?.(child, i + 1) ?? h.renderChildren([child]));
    // the empty lines at the end are only a place to write
    while (blocks.length && /^(?:\s|&nbsp;)*$/.test(blocks[blocks.length - 1]!)) blocks.pop();
    if (blocks.length === 0) return first;
    const quoted = blocks.map((b) => b.split('\n').map((l) => (l.trim() === '' ? '>' : `> ${l}`)).join('\n')).join('\n>\n');
    return `${first}\n${quoted}`;
  },

  addCommands() {
    return {
      toggleToggle:
        () =>
        ({ state, tr, dispatch }) => {
          const depth = toggleDepth(state.selection.$from);
          // tried on the side when only asked whether it would work
          const work = dispatch ? tr : state.tr;
          if (depth) return unwrap(work, state.selection.$from, depth);
          return wrapLine(work, state.selection.from) || insertBelow(work, state.selection.$from);
        },
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: /^\s*>\s$/,
        handler: ({ state, range }) => {
          const { tr } = state;
          tr.delete(range.from, range.to);
          return wrapLine(tr, tr.mapping.map(range.from)) ? undefined : null;
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    const fold = () => {
      const { state, view } = this.editor;
      const { $from } = state.selection;
      if ($from.parent.type.name !== 'toggleTitle') return false;
      const tr = setToggleOpen(state, $from.before($from.depth - 1), !$from.node($from.depth - 1).attrs.open);
      if (tr) view.dispatch(tr);
      return true;
    };
    return {
      Enter: () => enterInTitle(this.editor),
      // a title is one line
      'Shift-Enter': () => enterInTitle(this.editor),
      'Mod-Enter': fold,
      Backspace: () => backspace(this.editor),
      // the browser stops at the hidden lines instead of stepping over them
      ArrowRight: () => stepOver(this.editor, 1),
      ArrowLeft: () => stepOver(this.editor, -1),
      Delete: () => {
        // would pull the first hidden line into the title
        const { $from, empty } = this.editor.state.selection;
        if (!empty || $from.parent.type.name !== 'toggleTitle' || $from.parentOffset < $from.parent.content.size) return false;
        const toggle = $from.node($from.depth - 1);
        return !toggle.attrs.open && toggle.childCount > 1;
      },
    };
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'np-toggle';
      dom.dataset.type = 'toggle';
      dom.style.setProperty('--np-toggle-placeholder', JSON.stringify(this.options.titlePlaceholder()));
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'np-toggle-button';
      button.contentEditable = 'false';
      button.tabIndex = -1;
      button.setAttribute('aria-label', this.options.buttonLabel());
      const contentDOM = document.createElement('div');
      contentDOM.className = 'np-toggle-content';
      dom.append(button, contentDOM);
      const read = (n: PMNode) => {
        dom.dataset.open = String(n.attrs.open);
        button.setAttribute('aria-expanded', String(n.attrs.open));
      };
      read(node);
      // the caret (and the phone's keyboard) stays where it is
      button.addEventListener('mousedown', (e) => e.preventDefault());
      button.addEventListener('click', (e) => {
        e.preventDefault();
        const pos = getPos();
        if (typeof pos !== 'number') return;
        const tr = setToggleOpen(editor.state, pos, dom.dataset.open !== 'true');
        if (tr) editor.view.dispatch(tr);
      });
      return {
        dom,
        contentDOM,
        update: (next) => {
          if (next.type.name !== 'toggle') return false;
          read(next);
          return true;
        },
        stopEvent: (e) => button.contains(e.target as globalThis.Node),
        ignoreMutation: (m) => m.type !== 'selection' && !contentDOM.contains(m.target),
      };
    };
  },
});

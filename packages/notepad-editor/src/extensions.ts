// The one list of TipTap extensions shared by the React component and the WebView page, so both
// platforms type and serialize exactly alike.
import { Extension, InputRule, textInputRule, type Editor, type Extensions } from '@tiptap/core';
import Link from '@tiptap/extension-link';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import Paragraph from '@tiptap/extension-paragraph';
import Typography from '@tiptap/extension-typography';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';

/**
 * Typography is kept to the three rules we want: `->`, `<-` and `...`. Everything else it ships is
 * off on purpose: smart quotes and `--` -> dash would make text unpredictable (and `---` must stay
 * typable as a horizontal rule), and `2*3` -> multiplication would fight the `*italic*` rule.
 * Listing every rule explicitly means a future TipTap release that adds a rule cannot sneak in.
 */
export const TYPOGRAPHY_OPTIONS = {
  leftArrow: '←',
  rightArrow: '→',
  ellipsis: '…',
  emDash: false,
  openDoubleQuote: false,
  closeDoubleQuote: false,
  openSingleQuote: false,
  closeSingleQuote: false,
  copyright: false,
  trademark: false,
  servicemark: false,
  registeredTrademark: false,
  oneHalf: false,
  oneQuarter: false,
  threeQuarters: false,
  plusMinus: false,
  notEqual: false,
  laquo: false,
  raquo: false,
  multiplication: false,
  superscriptTwo: false,
  superscriptThree: false,
} as const;

/** Typography has no `=>` rule, so add it next to the others. */
export const DoubleArrow = Extension.create({
  name: 'doubleArrow',
  addInputRules() {
    return [textInputRule({ find: /=>$/, replace: '⇒' })];
  },
});

/**
 * `[ ] ` / `[] ` typed in an existing list item turns that item into a task item.
 * TipTap's own task rule only wraps a plain paragraph: inside a bullet it cannot replace the
 * item's first paragraph, so nothing would happen. Here the list is split around the item and the
 * item is swapped for a one-item task list; siblings keep their list type.
 */
export const TaskInList = Extension.create({
  name: 'taskInList',
  // must run before the TaskItem rule, which would otherwise try (and fail) first
  priority: 1000,
  addInputRules() {
    return [
      new InputRule({
        find: /^\s*\[([ xX]?)\]\s$/,
        handler: ({ state, range, match }) => {
          const { schema } = state;
          const taskList = schema.nodes.taskList;
          const taskItem = schema.nodes.taskItem;
          if (!taskList || !taskItem) return null;
          const $from = state.doc.resolve(range.from);
          let itemDepth = -1;
          for (let d = $from.depth; d > 0; d--) {
            if ($from.node(d).type.name === 'listItem') {
              itemDepth = d;
              break;
            }
          }
          // Only the item's own first line: `[ ] ` typed in a nested paragraph is left to TipTap.
          if (itemDepth < 0 || $from.depth !== itemDepth + 1 || $from.index(itemDepth) !== 0) return null;

          const list = $from.node(itemDepth - 1);
          const index = $from.index(itemDepth - 1);
          const listStart = $from.before(itemDepth - 1);
          const item = $from.node(itemDepth);
          const checked = match[1]?.toLowerCase() === 'x';

          const tr = state.tr.delete(range.from, range.to);
          // Rebuild the item from the document as it is now (the typed marker is gone).
          const cleaned = tr.doc.nodeAt(tr.mapping.map($from.before(itemDepth)));
          const itemContent = (cleaned ?? item).content;

          const pieces: PMNode[] = [];
          const sliceList = (from: number, to: number, startAttr?: number) => {
            if (from >= to) return;
            const items: PMNode[] = [];
            for (let i = from; i < to; i++) items.push(list.child(i));
            const attrs = startAttr === undefined ? list.attrs : { ...list.attrs, start: startAttr };
            pieces.push(list.type.create(attrs, items));
          };
          sliceList(0, index);
          pieces.push(taskList.create(null, taskItem.create({ checked }, itemContent)));
          const start = typeof list.attrs.start === 'number' ? list.attrs.start : undefined;
          sliceList(index + 1, list.childCount, start === undefined ? undefined : start + index + 1);

          const from = tr.mapping.map(listStart);
          const to = from + list.nodeSize - (range.to - range.from);
          tr.replaceWith(from, to, Fragment.from(pieces));

          // Put the cursor in the new item's (empty) first paragraph.
          let before = 0;
          for (const p of pieces) {
            if (p.type === taskList) break;
            before += p.nodeSize;
          }
          const cursor = from + before + 3; // taskList open + taskItem open + paragraph open
          tr.setSelection(TextSelection.create(tr.doc, cursor));
          return undefined;
        },
      }),
    ];
  },
});

/**
 * A bare URL that Markdown's autolink would read back as the same link. Anything the GFM autolink
 * could cut short (trailing punctuation, brackets, emphasis characters) keeps the `[text](url)` form.
 */
const BARE_URL = /^https?:\/\/[^\s<>()[\]*_`~\\]+[^\s<>()[\]*_`~\\.,:;!?'"]$/;

/**
 * Typed and pasted URLs become links whose text is the URL itself. TipTap would save them as
 * `[https://x](https://x)`, which is noisy to read on the other device; save them bare instead.
 */
export const NotepadLink = Link.extend({
  renderMarkdown(node, h, ctx) {
    const href = String(node.attrs?.href ?? '');
    const title = String(node.attrs?.title ?? '');
    const text = h.renderChildren(node);
    // TipTap renders a mark as an opening and a closing string around the text run, and passes the
    // run's plain text as `meta.markText`. Returning just the text makes both strings empty.
    const runText = (ctx?.meta as { markText?: string } | undefined)?.markText;
    if (!title && runText === href && BARE_URL.test(href)) return text;
    return title ? `[${text}](${href} "${title}")` : `[${text}](${href})`;
  },
});

/** A line that Markdown would read as a block (heading, list, quote, rule, fence) rather than text. */
const BLOCK_START = /^( {0,3})(#{1,6}(?=\s|$)|[-+*](?=\s|$)|\d{1,9}[.)](?=\s|$)|>|`{3,}|~{3,}|(?:-{3,}|\*{3,}|_{3,})\s*$|={3,}\s*$)/gm;

/**
 * TipTap does not escape a paragraph that merely starts with `#` or `- `, so such text (typed, then
 * un-converted with Backspace) would come back as a heading or list after a reload. Escape the first
 * character of every line that would be read as a block start.
 */
export const NotepadParagraph = Paragraph.extend({
  renderMarkdown(node, h, ctx) {
    const base = Paragraph.config.renderMarkdown?.call(this, node, h, ctx) ?? '';
    if (!base || base === '&nbsp;') return base;
    return base.replace(BLOCK_START, (_m, indent: string, marker: string) => {
      // "1." escapes the dot (the digit is not special); every other marker escapes its first char.
      const digits = /^\d+/.exec(marker)?.[0];
      return digits ? `${indent}${digits}\\${marker.slice(digits.length)}` : `${indent}\\${marker}`;
    });
  },
});

/**
 * Make a running editor show a new placeholder. TipTap copies extension options at creation, so the
 * text cannot be mutated afterwards; the extension is given a function instead (see
 * `CreateExtensionsOptions.placeholder`) and this only asks the view to redraw its decorations.
 */
export function refreshPlaceholder(editor: Editor): void {
  if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr);
}

export interface CreateExtensionsOptions {
  /** A function lets the host change the text later (then call `refreshPlaceholder`). */
  placeholder?: string | (() => string);
}

export function createExtensions({ placeholder }: CreateExtensionsOptions = {}): Extensions {
  return [
    // StarterKit v3 already brings: headings (# ), bullet/ordered lists, blockquote (> ), code block
    // (```), horizontal rule (---), bold/italic/strike/code, link (typed and pasted URLs), undo/redo,
    // and the list keymap (Enter continues, Enter on an empty item leaves, Tab / Shift+Tab indent).
    StarterKit.configure({
      // Plain Markdown has no underline; keeping the mark would let Cmd+U create text that cannot be saved.
      underline: false,
      // Replaced below by versions that serialize more carefully (see NotepadLink / NotepadParagraph).
      link: false,
      paragraph: false,
      // The trailing empty paragraph it keeps after a list or code block would be saved as an
      // extra blank line, so a document would grow every time it was saved and reloaded.
      // Enter on an empty item, a triple Enter in a code block and `---` already let you leave a block.
      trailingNode: false,
    }),
    NotepadParagraph,
    NotepadLink.configure({ openOnClick: false, autolink: true, linkOnPaste: true }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TaskInList,
    Typography.configure(TYPOGRAPHY_OPTIONS),
    DoubleArrow,
    Placeholder.configure({ placeholder: placeholder ?? '' }),
    Markdown,
  ];
}

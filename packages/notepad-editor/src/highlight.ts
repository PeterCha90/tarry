// The highlighter. Markdown has none, so it is saved as `<mark>text</mark>` (yellow) or `<mark class="green">`: any
// Markdown reader shows it as marked text. Colours are names, not values, so each theme can draw them its own way.
import { Mark, markInputRule, type Editor } from '@tiptap/core';
import { DEFAULT_HIGHLIGHT, HIGHLIGHT_COLORS, type HighlightColor } from './bridge.js';

const OPEN = /^<mark(?:\s+class="([a-z-]*)")?\s*>/i;

/** An unknown colour (from a newer version, or written by hand) still shows as highlighted. */
const colorOf = (name: unknown): HighlightColor => HIGHLIGHT_COLORS.find((c) => c === name) ?? DEFAULT_HIGHLIGHT;

export const NotepadHighlight = Mark.create({
  name: 'highlight',

  addAttributes() {
    return {
      color: {
        default: DEFAULT_HIGHLIGHT,
        parseHTML: (el) => colorOf(el.getAttribute('class')),
        renderHTML: ({ color }) => (color === DEFAULT_HIGHLIGHT ? {} : { class: color as string }),
      },
    };
  },

  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: ({ HTMLAttributes }) => ['mark', HTMLAttributes, 0],

  parseMarkdown(token, h) {
    return h.applyMark('highlight', h.parseInline(token.tokens ?? []), { color: colorOf((token as { color?: string }).color) });
  },
  renderMarkdown(node, h) {
    const color = colorOf(node.attrs?.color);
    return `<mark${color === DEFAULT_HIGHLIGHT ? '' : ` class="${color}"`}>${h.renderChildren(node)}</mark>`;
  },
  markdownTokenizer: {
    name: 'highlight',
    level: 'inline',
    start: (src) => src.search(/<mark[\s>]/i),
    tokenize(src, _tokens, lexer) {
      const open = OPEN.exec(src);
      if (!open) return undefined;
      // the end tag, but not one inside a code span or behind a backslash
      const next = /\\[\s\S]|(`+)(?!`)[\s\S]*?[^`]\1(?!`)|<\/mark>/gi;
      next.lastIndex = open[0].length;
      for (let m = next.exec(src); m; m = next.exec(src)) {
        if (m[0].toLowerCase() !== '</mark>') continue;
        const text = src.slice(open[0].length, m.index);
        if (!text) return undefined;
        return { type: 'highlight', raw: src.slice(0, next.lastIndex), text, color: open[1], tokens: lexer.inlineTokens(text) };
      }
      return undefined;
    },
  },

  // the notation other Markdown editors use
  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)(==(?!\s)([^=]+)(?<!\s)==)$/, type: this.type })];
  },
  addKeyboardShortcuts() {
    return { 'Mod-Shift-h': () => setHighlight(this.editor, highlightAt(this.editor) ?? DEFAULT_HIGHLIGHT) };
  },
});

/** The colour at the caret or over the selection, or null. */
export function highlightAt(editor: Editor): HighlightColor | null {
  return editor.isActive('highlight') ? colorOf(editor.getAttributes('highlight').color) : null;
}

/** Whether the text right after the caret is highlighted: false at the end of a stretch, where typing goes on. */
const highlightAfter = (editor: Editor): boolean => !!editor.state.selection.$from.nodeAfter?.marks.some((m) => m.type.name === 'highlight');

/**
 * Colours the selection; the colour it already has, or null, takes the highlight off. With only a caret the whole
 * highlighted stretch around it changes. Outside one, or at the end of one, it is about what is typed next.
 */
export function setHighlight(editor: Editor, color: HighlightColor | null): boolean {
  const now = highlightAt(editor);
  const { empty, from } = editor.state.selection;
  const off = color === null || color === now;
  const stretch = empty && now !== null && (highlightAfter(editor) || (color === null && !editor.state.storedMarks));
  const c = editor.chain().focus();
  if (stretch) c.extendMarkRange('highlight');
  if (off) c.unsetMark('highlight');
  else c.setMark('highlight', { color });
  if (stretch) c.setTextSelection(from);
  return c.run();
}

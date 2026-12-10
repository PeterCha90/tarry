import { Editor } from '@tiptap/core';
import { createExtensions } from '../src/extensions.js';
import { getMarkdown } from '../src/markdown.js';

export function makeEditor(markdown = ''): Editor {
  return new Editor({
    element: document.createElement('div'),
    extensions: createExtensions({ placeholder: 'Write' }),
    content: markdown,
    contentType: 'markdown',
  });
}

/**
 * Type text the way the browser does: each character goes through ProseMirror's `handleTextInput`
 * hooks first (that is where input rules such as `- ` or `->` live) and is only inserted as plain
 * text when no rule consumed it.
 */
export function type(editor: Editor, text: string): void {
  for (const ch of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp('handleTextInput', (f) => f(editor.view, from, to, ch, () => editor.state.tr.insertText(ch, from, to)));
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(ch, from, to));
  }
}

/** Press a key through ProseMirror's keydown handlers (list Enter, Tab, ...). */
export function press(editor: Editor, key: string, init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  return !!editor.view.someProp('handleKeyDown', (f) => f(editor.view, event));
}

/** The document's top-level shape, e.g. ['bulletList', 'paragraph']. */
export function blocks(editor: Editor): string[] {
  return (editor.getJSON().content ?? []).map((n) => n.type ?? '?');
}

export { getMarkdown };

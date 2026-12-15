// Serialize / load helpers shared by the component and the WebView page.
import type { Editor } from '@tiptap/core';

/**
 * The document as Markdown. Trailing blank lines are dropped: an empty last paragraph (for example
 * the one left after typing `---`) would otherwise be saved as extra newlines, and the host would
 * see a "change" that is not one.
 */
export function getMarkdown(editor: Editor): string {
  return editor.getMarkdown().replace(/(?:\s|&nbsp;)+$/, '');
}

/** Replace the whole document with Markdown without firing `onUpdate`. */
export function setMarkdown(editor: Editor, markdown: string): void {
  editor.commands.setContent(markdown, { contentType: 'markdown', emitUpdate: false });
}

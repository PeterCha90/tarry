// The editing commands a host's toolbar can ask for, by name, and which of them are on at the caret.
import type { Editor } from '@tiptap/core';
import { DEFAULT_HIGHLIGHT, type EditorCommand, type EditorState, type HighlightColor } from './bridge.js';
import { insertPageBreak } from './pageBreak.js';
import { highlightAt, setHighlight } from './highlight.js';

/** The blocks and marks of `EditorCommand` that can be "on" at the caret. */
export function activeCommands(editor: Editor): EditorCommand[] {
  const on: EditorCommand[] = [];
  if (editor.isActive('heading')) on.push('heading');
  if (editor.isActive('bold')) on.push('bold');
  if (editor.isActive('underline')) on.push('underline');
  if (editor.isActive('strike')) on.push('strike');
  if (editor.isActive('highlight')) on.push('highlight');
  if (editor.isActive('bulletList')) on.push('bulletList');
  if (editor.isActive('taskList')) on.push('taskList');
  if (editor.isActive('toggle')) on.push('toggle');
  if (editor.isActive('blockquote')) on.push('quote');
  return on;
}

/** The kind of list item the caret is in (the innermost one), or null outside a list. */
function itemAt(editor: Editor): 'listItem' | 'taskItem' | null {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const { name } = $from.node(d).type;
    if (name === 'listItem' || name === 'taskItem') return name;
  }
  return null;
}

export function editorState(editor: Editor): EditorState {
  const item = itemAt(editor);
  return {
    active: activeCommands(editor),
    highlight: highlightAt(editor),
    ...(item && editor.can().sinkListItem(item) ? { canIndent: true } : {}),
    ...(item && editor.can().liftListItem(item) ? { canOutdent: true } : {}),
  };
}

/** `color` is for `highlight`: null takes it off. */
export function runCommand(editor: Editor, name: EditorCommand, color?: HighlightColor | null): void {
  const c = editor.chain().focus();
  switch (name) {
    case 'heading': {
      // one button for all three sizes: large, medium, small, then plain text again
      const level = editor.isActive('heading') ? Number(editor.getAttributes('heading').level) : 0;
      if (level >= 3) c.setParagraph().run();
      else c.setHeading({ level: (level + 1) as 1 | 2 | 3 }).run();
      return;
    }
    case 'bold':
      c.toggleBold().run();
      return;
    case 'underline':
      c.toggleUnderline().run();
      return;
    case 'strike':
      c.toggleStrike().run();
      return;
    case 'highlight':
      setHighlight(editor, color === undefined ? DEFAULT_HIGHLIGHT : color);
      return;
    case 'bulletList':
      c.toggleBulletList().run();
      return;
    case 'taskList':
      c.toggleTaskList().run();
      return;
    case 'toggle':
      c.toggleToggle().run();
      return;
    case 'quote':
      c.toggleBlockquote().run();
      return;
    // the same steps as Tab and Shift+Tab; Markdown has no indent outside a list
    case 'indent':
    case 'outdent': {
      const item = itemAt(editor);
      if (!item) return;
      if (name === 'indent') c.sinkListItem(item).run();
      else c.liftListItem(item).run();
      return;
    }
    case 'pageBreak':
      if (!insertPageBreak(editor)) return;
      editor.commands.focus();
      return;
    case 'undo':
      c.undo().run();
      return;
    case 'redo':
      c.redo().run();
      return;
  }
}

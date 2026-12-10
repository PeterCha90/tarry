import { EditorContent, useEditor } from '@tiptap/react';
import { useEffect, useMemo, useRef } from 'react';
import { createExtensions, refreshPlaceholder } from './extensions.js';
import { getMarkdown, setMarkdown } from './markdown.js';

export interface NotepadEditorProps {
  /**
   * The Markdown document. When it changes to something other than what the editor last emitted,
   * the document is replaced (an update from another device). The editor's own echoes do not move
   * the cursor.
   */
  value: string;
  onChange: (markdown: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  editable?: boolean;
  className?: string;
}

/**
 * How many of our own recent emissions still count as echoes. A host that saves asynchronously can
 * hand back an older value after the user has typed on; treating that as "remote" would roll the
 * text back under the cursor.
 */
const ECHO_MEMORY = 16;

export function NotepadEditor({ value, onChange, placeholder, autoFocus, editable = true, className }: NotepadEditorProps) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const echoes = useRef<string[]>([value]);
  const placeholderRef = useRef(placeholder ?? '');
  placeholderRef.current = placeholder ?? '';
  // Created once, so a new placeholder never rebuilds the editor (and never interrupts typing).
  const extensions = useMemo(() => createExtensions({ placeholder: () => placeholderRef.current }), []);

  const editor = useEditor({
    extensions,
    content: value,
    contentType: 'markdown',
    editable,
    autofocus: autoFocus ? 'end' : false,
    onUpdate: ({ editor: ed }) => {
      const markdown = getMarkdown(ed);
      echoes.current = [markdown, ...echoes.current].slice(0, ECHO_MEMORY);
      onChangeRef.current(markdown);
    },
  });

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (echoes.current.includes(value)) return;
    // Also not remote: the host normalised our output (for example trailing newline) and sent it back.
    if (value === getMarkdown(editor)) {
      echoes.current = [value, ...echoes.current].slice(0, ECHO_MEMORY);
      return;
    }
    const { from, to } = editor.state.selection;
    setMarkdown(editor, value);
    echoes.current = [value];
    // A replaced document would otherwise jump the caret to the start; keep it near where it was.
    const max = editor.state.doc.content.size;
    editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) });
  }, [value, editor]);

  useEffect(() => {
    if (editor && !editor.isDestroyed && editor.isEditable !== editable) editor.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    if (editor) refreshPlaceholder(editor);
  }, [editor, placeholder]);

  return <EditorContent editor={editor} className={className ? `np-root ${className}` : 'np-root'} />;
}

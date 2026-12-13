import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { useEffect, useMemo, useRef } from 'react';
import { createExtensions, refreshPlaceholder, type ResolveImage } from './extensions.js';
import { getMarkdown, setMarkdown } from './markdown.js';
import { addPlaceholder, pictureSpot, removePlaceholder, UploadPlaceholders } from './uploadPlaceholders.js';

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
  /** Gives a picture's bytes for the reference written in the note (see `NotepadImage`). */
  resolveImage?: ResolveImage;
  /**
   * Stores a dropped or pasted picture and answers with the reference to write into the note. Without it,
   * dropped and pasted files are left to the browser's default (nothing is inserted).
   */
  uploadImage?: (file: File) => Promise<{ src: string; alt?: string }>;
  /** A picture could not be stored. */
  onImageError?: (error: unknown, file: File) => void;
  /** Spoken label of the spinner shown on a picture that is still being stored. */
  uploadingLabel?: string;
  /** Dropped files that are not pictures. They are ignored; the host may say so. */
  onRejectedFiles?: (files: File[]) => void;
}

const imageFiles = (dt: DataTransfer | null): File[] => Array.from(dt?.files ?? []).filter((f) => f.type.startsWith('image/'));

/**
 * How many of our own recent emissions still count as echoes. A host that saves asynchronously can
 * hand back an older value after the user has typed on; treating that as "remote" would roll the
 * text back under the cursor.
 */
const ECHO_MEMORY = 16;

export function NotepadEditor({ value, onChange, placeholder, autoFocus, editable = true, className, resolveImage, uploadImage, onImageError, onRejectedFiles, uploadingLabel }: NotepadEditorProps) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const images = useRef({ resolveImage, uploadImage, onImageError, onRejectedFiles });
  images.current = { resolveImage, uploadImage, onImageError, onRejectedFiles };
  const editorRef = useRef<Editor | null>(null);

  /**
   * Each picture shows at once, blurred under a spinner, at the spot it will get (see `pictureSpot`), then is stored
   * one after another and swapped for the real picture. A failed one just disappears.
   */
  const addImages = async (files: File[]) => {
    const upload = images.current.uploadImage;
    const first = editorRef.current;
    if (!upload || !first || first.isDestroyed) return;
    const pending = files.map((file) => {
      const id = {};
      const url = URL.createObjectURL(file);
      addPlaceholder(first, id, pictureSpot(first.state), url);
      return { file, id, url };
    });
    for (const { file, id, url } of pending) {
      try {
        const { src, alt } = await upload(file);
        const ed = editorRef.current;
        if (ed && !ed.isDestroyed) {
          removePlaceholder(ed, id, { src, alt: alt ?? file.name });
          ed.commands.focus();
        }
      } catch (e) {
        const ed = editorRef.current;
        if (ed && !ed.isDestroyed) removePlaceholder(ed, id);
        images.current.onImageError?.(e, file);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  };
  const echoes = useRef<string[]>([value]);
  const labelRef = useRef(uploadingLabel ?? 'Uploading picture');
  labelRef.current = uploadingLabel ?? 'Uploading picture';
  const placeholderRef = useRef(placeholder ?? '');
  placeholderRef.current = placeholder ?? '';
  // Created once, so a new placeholder never rebuilds the editor (and never interrupts typing).
  const extensions = useMemo(
    () => [
      ...createExtensions({ placeholder: () => placeholderRef.current, resolveImage: (src) => images.current.resolveImage?.(src) ?? Promise.resolve(null) }),
      UploadPlaceholders.configure({ label: () => labelRef.current }),
    ],
    [],
  );

  const editor = useEditor({
    extensions,
    content: value,
    contentType: 'markdown',
    editable,
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      // a picture dragged in from outside (not a move inside the note) lands where it was dropped
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false;
        const all = Array.from(event.dataTransfer?.files ?? []);
        if (all.length === 0) return false;
        // a dropped file is never left to the webview, which would open it in place of the app
        event.preventDefault();
        const files = imageFiles(event.dataTransfer);
        if (files.length < all.length) images.current.onRejectedFiles?.(all.filter((f) => !files.includes(f)));
        if (files.length === 0 || !images.current.uploadImage || !view.editable) return true;
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        if (at !== undefined) editorRef.current?.commands.setTextSelection(at);
        void addImages(files);
        return true;
      },
      handlePaste: (view, event) => {
        if (!images.current.uploadImage || !view.editable) return false;
        const files = imageFiles(event.clipboardData);
        if (files.length === 0) return false;
        event.preventDefault();
        void addImages(files);
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      const markdown = getMarkdown(ed);
      echoes.current = [markdown, ...echoes.current].slice(0, ECHO_MEMORY);
      onChangeRef.current(markdown);
    },
  });

  editorRef.current = editor;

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

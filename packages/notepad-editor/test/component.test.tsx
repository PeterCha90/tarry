import type { Editor } from '@tiptap/core';
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotepadEditor } from '../src/index.js';
import { getMarkdown, type } from './helpers.js';

function editorOf(container: HTMLElement): Editor {
  const dom = container.querySelector('.ProseMirror') as (HTMLElement & { editor?: Editor }) | null;
  if (!dom?.editor) throw new Error('editor not mounted');
  return dom.editor;
}

describe('NotepadEditor value semantics', () => {
  it('renders the initial Markdown', () => {
    const { container } = render(<NotepadEditor value={'# Hi\n\n- a'} onChange={() => {}} />);
    expect(container.querySelector('h1')?.textContent).toBe('Hi');
    expect(container.querySelector('li')?.textContent).toBe('a');
  });

  it('emits Markdown when the user types, and not for the initial load', () => {
    const onChange = vi.fn();
    const { container } = render(<NotepadEditor value="" onChange={onChange} />);
    expect(onChange).not.toHaveBeenCalled();
    const editor = editorOf(container);
    act(() => type(editor, '- hello'));
    expect(onChange).toHaveBeenLastCalledWith('- hello');
  });

  it('replaces the document when value changes to something it did not emit', () => {
    const { container, rerender } = render(<NotepadEditor value="local" onChange={() => {}} />);
    rerender(<NotepadEditor value={'# from the other device'} onChange={() => {}} />);
    expect(container.querySelector('h1')?.textContent).toBe('from the other device');
    expect(getMarkdown(editorOf(container))).toBe('# from the other device');
  });

  it('does not reset the selection when the host echoes back what the editor emitted', () => {
    let latest = 'hello world';
    const onChange = (m: string) => {
      latest = m;
    };
    const { container, rerender } = render(<NotepadEditor value={latest} onChange={onChange} />);
    const editor = editorOf(container);
    act(() => {
      editor.commands.setTextSelection(3);
      type(editor, 'X'); // "heXllo world", caret after X
    });
    expect(latest).toBe('heXllo world');
    const before = editor.state.selection.from;
    const docBefore = editor.state.doc;
    rerender(<NotepadEditor value={latest} onChange={onChange} />);
    expect(editor.state.selection.from).toBe(before);
    expect(editor.state.doc).toBe(docBefore); // untouched, not even re-created
  });

  it('treats an older echo (slow host) as an echo too, so typing is not rolled back', () => {
    const emitted: string[] = [];
    const onChange = (m: string) => emitted.push(m);
    const { container, rerender } = render(<NotepadEditor value="" onChange={onChange} />);
    const editor = editorOf(container);
    act(() => type(editor, 'ab'));
    expect(emitted).toEqual(['a', 'ab']);
    rerender(<NotepadEditor value="a" onChange={onChange} />); // host is one step behind
    expect(getMarkdown(editor)).toBe('ab');
  });

  it('applies a genuine remote change after echoes and keeps the caret within the document', () => {
    const { container, rerender } = render(<NotepadEditor value="hello world" onChange={() => {}} />);
    const editor = editorOf(container);
    act(() => editor.commands.setTextSelection(10));
    rerender(<NotepadEditor value="hi" onChange={() => {}} />);
    expect(getMarkdown(editor)).toBe('hi');
    expect(editor.state.selection.from).toBeLessThanOrEqual(editor.state.doc.content.size);
  });

  it('honours editable and placeholder', () => {
    const { container, rerender } = render(<NotepadEditor value="" onChange={() => {}} placeholder="Write here" />);
    const editor = editorOf(container);
    expect(editor.isEditable).toBe(true);
    expect(container.querySelector('[data-placeholder]')?.getAttribute('data-placeholder')).toBe('Write here');
    rerender(<NotepadEditor value="" onChange={() => {}} placeholder="Other" />);
    expect(container.querySelector('[data-placeholder]')?.getAttribute('data-placeholder')).toBe('Other');
    rerender(<NotepadEditor value="" onChange={() => {}} placeholder="Other" editable={false} />);
    expect(editor.isEditable).toBe(false);
  });

  it('adds the host class next to np-root', () => {
    const { container } = render(<NotepadEditor value="" onChange={() => {}} className="mine" />);
    expect(container.querySelector('.np-root.mine')).not.toBeNull();
  });
});

describe('NotepadEditor pictures', () => {
  const png = () => new File(['x'], 'shot.png', { type: 'image/png' });
  const fakeEvent = (key: 'clipboardData' | 'dataTransfer', files: File[]) => ({ [key]: { files }, preventDefault: vi.fn(), clientX: 0, clientY: 0 }) as unknown as ClipboardEvent & DragEvent;

  it('stores a pasted picture through the host and writes its reference into the note', async () => {
    const onChange = vi.fn();
    const uploadImage = vi.fn(async (f: File) => ({ src: 'tarry-file:abc', alt: f.name }));
    const { container } = render(<NotepadEditor value="hello" onChange={onChange} uploadImage={uploadImage} resolveImage={async () => 'blob:x'} />);
    const editor = editorOf(container);
    const event = fakeEvent('clipboardData', [png()]);
    let handled: unknown;
    await act(async () => {
      handled = editor.view.someProp('handlePaste', (f) => f(editor.view, event, editor.state.doc.slice(0, 0)));
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
    });
    expect(handled).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(uploadImage).toHaveBeenCalledTimes(1);
    expect(onChange.mock.lastCall?.[0]).toContain('![shot.png](tarry-file:abc)');
  });

  it('a dropped picture is stored too; a move inside the note is left alone and another kind of file is refused', async () => {
    const onChange = vi.fn();
    const uploadImage = vi.fn(async () => ({ src: 'tarry-file:d1' }));
    const onRejectedFiles = vi.fn();
    const { container } = render(<NotepadEditor value="hello" onChange={onChange} uploadImage={uploadImage} onRejectedFiles={onRejectedFiles} />);
    const editor = editorOf(container);
    const drop = (event: DragEvent, moved: boolean) => editor.view.someProp('handleDrop', (f) => f(editor.view, event, editor.state.doc.slice(0, 0), moved));
    expect(drop(fakeEvent('dataTransfer', [png()]), true)).toBeFalsy();
    // taken, so the webview does not open the file in place of the app, but nothing is stored
    const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    expect(drop(fakeEvent('dataTransfer', [pdf]), false)).toBe(true);
    expect(onRejectedFiles).toHaveBeenCalledWith([pdf]);
    expect(uploadImage).not.toHaveBeenCalled();
    await act(async () => {
      expect(drop(fakeEvent('dataTransfer', [png()]), false)).toBe(true);
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
    });
    // on a line of its own under the text it was dropped on, never inside that text
    expect(onChange.mock.lastCall?.[0]).toBe('hello\n\n![shot.png](tarry-file:d1)');
  });

  it('reports a picture that could not be stored and inserts nothing', async () => {
    const onChange = vi.fn();
    const onImageError = vi.fn();
    const { container } = render(<NotepadEditor value="hello" onChange={onChange} uploadImage={async () => Promise.reject(new Error('offline'))} onImageError={onImageError} />);
    const editor = editorOf(container);
    await act(async () => {
      editor.view.someProp('handlePaste', (f) => f(editor.view, fakeEvent('clipboardData', [png()]), editor.state.doc.slice(0, 0)));
      await vi.waitFor(() => expect(onImageError).toHaveBeenCalled());
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  describe('while a picture is being stored', () => {
    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => 'blob:preview') as never;
      URL.revokeObjectURL = vi.fn() as never;
    });
    const paste = (editor: ReturnType<typeof editorOf>, files: File[]) =>
      editor.view.someProp('handlePaste', (f) => f(editor.view, fakeEvent('clipboardData', files), editor.state.doc.slice(0, 0)));

    it('shows the picture blurred at once, keeps it out of the Markdown, then swaps in the real one', async () => {
      const onChange = vi.fn();
      let finish!: (v: { src: string; alt: string }) => void;
      const uploadImage = vi.fn(() => new Promise<{ src: string; alt: string }>((r) => (finish = r)));
      const { container } = render(<NotepadEditor value="hello" onChange={onChange} uploadImage={uploadImage} uploadingLabel="Uploading" />);
      const editor = editorOf(container);
      await act(async () => {
        paste(editor, [png()]);
      });
      const box = container.querySelector('.np-upload');
      expect(box?.getAttribute('role')).toBe('status');
      expect(box?.getAttribute('aria-label')).toBe('Uploading');
      expect(container.querySelector<HTMLImageElement>('.np-upload-img')?.src).toBe('blob:preview');
      expect(container.querySelector('.np-upload-spinner')).not.toBeNull();
      expect(getMarkdown(editor)).toBe('hello');
      expect(onChange).not.toHaveBeenCalled();
      await act(async () => finish({ src: 'tarry-file:abc', alt: 'shot.png' }));
      expect(container.querySelector('.np-upload')).toBeNull();
      expect(getMarkdown(editor)).toBe('hello\n\n![shot.png](tarry-file:abc)');
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
    });

    it('gives every picture its own placeholder before the first is stored', async () => {
      const done: Array<(v: { src: string }) => void> = [];
      const uploadImage = vi.fn(() => new Promise<{ src: string }>((r) => done.push(r)));
      const { container } = render(<NotepadEditor value="hello" onChange={() => {}} uploadImage={uploadImage} />);
      const editor = editorOf(container);
      await act(async () => {
        paste(editor, [png(), png()]);
      });
      expect(container.querySelectorAll('.np-upload')).toHaveLength(2);
      await act(async () => done[0]?.({ src: 'tarry-file:1' }));
      await vi.waitFor(() => expect(done).toHaveLength(2));
      await act(async () => done[1]?.({ src: 'tarry-file:2' }));
      expect(container.querySelectorAll('.np-upload')).toHaveLength(0);
      expect(getMarkdown(editor)).toBe('hello\n\n![shot.png](tarry-file:1)\n\n![shot.png](tarry-file:2)');
    });

    it('removes the placeholder and reports the error when the upload fails', async () => {
      const onImageError = vi.fn();
      const err = new Error('offline');
      const { container } = render(<NotepadEditor value="hello" onChange={() => {}} uploadImage={() => Promise.reject(err)} onImageError={onImageError} />);
      const editor = editorOf(container);
      await act(async () => {
        paste(editor, [png()]);
        await vi.waitFor(() => expect(onImageError).toHaveBeenCalledWith(err, expect.any(File)));
      });
      expect(container.querySelector('.np-upload')).toBeNull();
      expect(getMarkdown(editor)).toBe('hello');
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
    });

    it('does not throw when the editor is gone before the upload ends', async () => {
      let finish!: (v: { src: string }) => void;
      const uploadImage = () => new Promise<{ src: string }>((r) => (finish = r));
      const { container, unmount } = render(<NotepadEditor value="hello" onChange={() => {}} uploadImage={uploadImage} />);
      const editor = editorOf(container);
      await act(async () => {
        paste(editor, [png()]);
      });
      unmount();
      await act(async () => finish({ src: 'tarry-file:x' }));
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
    });
  });

  it('without a host that stores pictures, a paste is not taken over', () => {
    const { container } = render(<NotepadEditor value="hello" onChange={() => {}} />);
    const editor = editorOf(container);
    const event = fakeEvent('clipboardData', [png()]);
    // only our own handler is asked: ProseMirror's default paste is not what is under test
    const ours = editor.view.props.handlePaste?.(editor.view, event, editor.state.doc.slice(0, 0));
    expect(ours).toBeFalsy();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

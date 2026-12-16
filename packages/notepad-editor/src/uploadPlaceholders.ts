// Pictures that are still being stored. They are drawn by decorations, not by document nodes, so the Markdown the
// editor emits never holds a half-inserted picture or a blob: address.
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

type Meta = { add: { id: object; pos: number; url: string } } | { remove: { id: object } };

const key = new PluginKey<DecorationSet>('npUploadPlaceholders');

export interface UploadPlaceholdersOptions {
  /** Spoken label of the spinner; read when the placeholder is drawn, so it can change later. */
  label: () => string;
}

export const UploadPlaceholders = Extension.create<UploadPlaceholdersOptions>({
  name: 'uploadPlaceholders',

  addOptions() {
    return { label: () => 'Uploading picture' };
  },

  addProseMirrorPlugins() {
    const label = this.options.label;
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            // follow the text the user keeps typing while the picture is stored
            let next = set.map(tr.mapping, tr.doc);
            const meta = tr.getMeta(key) as Meta | undefined;
            if (meta && 'add' in meta) {
              const { id, pos, url } = meta.add;
              next = next.add(tr.doc, [Decoration.widget(pos, () => placeholderDom(url, label()), { id })]);
            } else if (meta) {
              const { id } = meta.remove;
              next = next.remove(next.find(undefined, undefined, (spec) => spec.id === id));
            }
            return next;
          },
        },
        props: {
          decorations: (state) => key.getState(state),
        },
      }),
    ];
  },
});

function placeholderDom(url: string, label: string): HTMLElement {
  const box = document.createElement('div');
  box.className = 'np-upload';
  box.contentEditable = 'false';
  box.setAttribute('role', 'status');
  box.setAttribute('aria-busy', 'true');
  box.setAttribute('aria-label', label);
  const img = document.createElement('img');
  img.className = 'np-upload-img';
  img.alt = '';
  img.src = url;
  const spinner = document.createElement('span');
  spinner.className = 'np-upload-spinner';
  spinner.setAttribute('aria-hidden', 'true');
  box.append(img, spinner);
  return box;
}

/** Where a new picture goes: the empty line the caret is on, else just under the block the caret is in. */
export function pictureSpot(state: EditorState): number {
  const { $from } = state.selection;
  const emptyLine = $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0;
  if (emptyLine || $from.depth === 0) return $from.pos;
  // from the title of a folded toggle the picture would land out of sight: it goes below the toggle
  if ($from.parent.type.name === 'toggleTitle' && !$from.node(-1).attrs.open) return $from.after(-1);
  return $from.after();
}

/** Starts showing a placeholder at `pos` (see `pictureSpot`). */
export function addPlaceholder(editor: Editor, id: object, pos: number, url: string): void {
  editor.view.dispatch(editor.state.tr.setMeta(key, { add: { id, pos, url } } satisfies Meta));
}

/** Where the placeholder is now, or null when it is gone. */
export function placeholderPos(state: EditorState, id: object): number | null {
  const found = key.getState(state)?.find(undefined, undefined, (spec) => spec.id === id);
  return found?.[0]?.from ?? null;
}

/** Takes the placeholder away; with `image` the picture is put in its place in the same step (one undo). */
export function removePlaceholder(editor: Editor, id: object, image?: { src: string; alt: string }): void {
  const { state, view } = editor;
  const tr = state.tr;
  if (image) {
    const pos = placeholderPos(state, id);
    const type = state.schema.nodes.image;
    const para = state.schema.nodes.paragraph;
    if (pos !== null && type && para) {
      const $pos = state.doc.resolve(pos);
      const node = type.create(image);
      const emptyLine = $pos.parent.type === para && $pos.parent.content.size === 0;
      // the same own-line rule as when the placeholder was put down, for text typed there since
      const at = emptyLine || $pos.depth === 0 || $pos.parent.type.name === 'toggle' ? pos : $pos.after();
      if (emptyLine) tr.insert(at, node);
      else tr.insert(at, para.create(null, node));
    }
  }
  tr.setMeta(key, { remove: { id } } satisfies Meta);
  view.dispatch(tr);
}

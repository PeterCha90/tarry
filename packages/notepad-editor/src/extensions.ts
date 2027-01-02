// The one list of TipTap extensions shared by the React component and the WebView page, so both
// platforms type and serialize exactly alike.
import { Extension, InputRule, Node, textInputRule, wrappingInputRule, type Editor, type Extensions } from '@tiptap/core';
import Blockquote from '@tiptap/extension-blockquote';
import Code from '@tiptap/extension-code';
import Link from '@tiptap/extension-link';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import Paragraph from '@tiptap/extension-paragraph';
import { renderTableToMarkdown, Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import Typography from '@tiptap/extension-typography';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { closeHistory } from '@tiptap/pm/history';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { Marked, type marked } from 'marked';
import type { PictureWait } from './bridge.js';
import { cleanCrop, cropText, openCropFrame, parseCropText, splitCrop, type Crop, type CropFrame, type CropLabels } from './crop.js';
import { NotepadHighlight } from './highlight.js';
import { PageBreak } from './pageBreak.js';
import { Toggle, ToggleTitle } from './toggle.js';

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

/**
 * Inline code (`text`) that can also be bold, italic, struck or underlined. TipTap's code mark excludes every
 * other mark, so Cmd+B on code did nothing. Markdown allows it as long as the code span is innermost
 * (`**`x`**`), which is how the serializer writes it because code is the last inline mark in the schema.
 */
export const NotepadCode = Code.extend({
  excludes: '',
});

/** A quote is typed as `| `: `> ` makes a toggle (see toggle.ts). It is still saved as a Markdown quote. */
export const NotepadQuote = Blockquote.extend({
  addInputRules() {
    return [wrappingInputRule({ find: /^\s*\|\s$/, type: this.type })];
  },
});

/**
 * Tables, as the agent writes them into notes. Without them TipTap drops the whole table and the next save deletes it.
 * A Markdown cell is one run of text, so a cell holds lines only: no list, toggle or quote that could not be saved.
 */
const CELL_LINES = 'paragraph+';
const NotepadTable = Table.extend({
  // TipTap puts a blank line of its own around it
  renderMarkdown: (node, h) => renderTableToMarkdown(node, h).trim(),
});
const NotepadTableCell = TableCell.extend({ content: CELL_LINES });
const NotepadTableHeader = TableHeader.extend({ content: CELL_LINES });

/** A line that Markdown would read as a block (heading, list, quote, rule, fence) rather than text. */
const BLOCK_START = /^( {0,3})(#{1,6}(?=\s|$)|[-+*](?=\s|$)|\d{1,9}[.)](?=\s|$)|>|`{3,}|~{3,}|(?:-{3,}|\*{3,}|_{3,})\s*$|={3,}\s*$)/gm;

/**
 * TipTap does not escape a paragraph that merely starts with `#` or `- `, so such text (typed, then
 * un-converted with Backspace) would come back as a heading or list after a reload. Escape the first
 * character of every line that would be read as a block start.
 */
export const NotepadParagraph = Paragraph.extend({
  // TipTap lifts a picture that is alone on its line out of its paragraph, because its own image node is a block.
  // Ours is inline (as in Markdown), and a bare inline node at the top level would be an invalid document.
  parseMarkdown(token, helpers) {
    const tokens = token.tokens ?? [];
    if (tokens.length === 1 && tokens[0]?.type === 'image') return helpers.createNode('paragraph', undefined, helpers.parseInline(tokens));
    return Paragraph.config.parseMarkdown?.call(this, token, helpers) ?? [];
  },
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

/** Turns the `src` written in the note into something an `<img>` can show, or null when the picture is not available. */
export type ResolveImage = (src: string, onWait?: (state: PictureWait) => void) => Promise<string | null>;

/** The text under a picture's name for each state it can be in without bytes. */
export interface PictureStatus {
  loading?: string;
  missing?: string;
}

/**
 * When to ask again for a picture that was not available. A note written on another device can arrive before its
 * pictures do, and a download can fail: without this the box would stay until the note is opened again.
 */
export const IMAGE_RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

/** Sources an `<img>` may load as they are. Anything else goes through the host's `resolveImage`. */
const DIRECT_IMAGE = /^(data:image\/|blob:)/i;

const escapeXml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Room for a status line in the 300px box: 16px margin each side, with a little to spare. */
const STATUS_WIDTH = 250;

/**
 * Splits a status text into lines that fit the box. The widths are estimates at 13px (a Hangul or CJK character
 * is about a full em, Latin about 6px), so the lines stay short of the real edge in every system font.
 */
export const statusLines = (text: string): string[] => {
  const width = (s: string): number => [...s].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e7f ? 13 : 6.2), 0);
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && width(next) > STATUS_WIDTH) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
};

/**
 * What a picture without bytes shows: a dashed box with its name, drawn as an image of its own. An `<img>` without
 * a source lets the webview draw its own frame around the alt text, which looks different in every engine.
 * With a status (what the picture waits for) the box is wider and grows a line under the name for each line of it.
 */
const placeholderImage = (name: string, status?: string): string => {
  const chars = [...name];
  const label = escapeXml(chars.length > 26 ? `${chars.slice(0, 25).join('')}…` : name);
  const lines = status?.trim() ? statusLines(status.trim()) : [];
  const w = lines.length ? 300 : 260;
  const h = lines.length ? 54 + 18 * lines.length : 56;
  const text = lines.map((line, i) => `<text x="16" y="${52 + 18 * i}" font-family="system-ui,-apple-system,sans-serif" font-size="13" fill="#888">${escapeXml(line)}</text>`).join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
    `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="8" fill="none" stroke="#999" stroke-dasharray="4 4"/>` +
    '<path d="M16 18h22a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H16a2 2 0 0 1-2-2V20a2 2 0 0 1 2-2zm-2 16 7-7 5 5 4-4 10 9" fill="none" stroke="#999" stroke-width="1.5" stroke-linejoin="round"/>' +
    `<text x="52" y="33" font-family="system-ui,-apple-system,sans-serif" font-size="14" fill="#888">${label}</text>` +
    text +
    '</svg>';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

/** Pictures stored in Tarry: only these can be on another device, so only these say what they wait for. */
const STORED_IMAGE = /^tarry-file:/i;

const escapeAlt = (s: string): string => s.replace(/([\\[\]])/g, '\\$1').replace(/\s+/g, ' ');
const markdownTarget = (src: string): string => (/[\s()<>]/.test(src) ? `<${src.replace(/[<>]/g, '')}>` : src);

/** How much smaller the page is drawn than it is laid out (the A4 view, see pageGuides.ts). */
const scaleOf = (el: HTMLElement): number => (el.offsetWidth > 0 ? el.getBoundingClientRect().width / el.offsetWidth : 1) || 1;

const MIN_IMAGE_WIDTH = 48;
const MAX_IMAGE_WIDTH = 4000;
const SIZED_ALT = /^(.*)\|(\d{2,4})$/s;
const cleanWidth = (value: unknown): number | null => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= MIN_IMAGE_WIDTH ? Math.min(n, MAX_IMAGE_WIDTH) : null;
};

/**
 * A picture in the note, written as Markdown `![alt](src)`. The note holds only a reference; the bytes come from
 * the host through `resolve` (the page never loads a picture from the network by itself, so a pasted web image
 * shows as its alt text). Inline like in Markdown, drawn on its own line by the stylesheet.
 *
 * A picture resized by its corner keeps its width in the name, the way Obsidian writes it: `![alt|320](src)`.
 * A cropped one says which part shows, in percent: `![alt|crop:10,0,80,50|320](src)` (see crop.ts).
 * Every other reader of the note still sees a plain Markdown image.
 */
export const NotepadImage = Node.create<{
  resolve: ResolveImage | null;
  cropLabels: () => CropLabels | undefined;
  pictureStatus: () => PictureStatus;
}>({
  name: 'image',
  group: 'inline',
  inline: true,
  atom: true,
  draggable: true,
  selectable: true,

  addOptions() {
    return { resolve: null, cropLabels: () => undefined, pictureStatus: () => ({}) };
  },

  addAttributes() {
    return {
      src: { default: '' },
      alt: { default: '' },
      title: { default: null },
      /** Shown width in CSS pixels; null is the picture's own size. */
      width: { default: null },
      /** The part that shows; null is all of it. */
      crop: { default: null },
    };
  },

  // only our own markup (copy and paste inside the editor): an <img> pasted from a web page is not taken over
  parseHTML() {
    return [
      {
        tag: 'img[data-np-src]',
        getAttrs: (el) => ({
          src: el.getAttribute('data-np-src') ?? '',
          alt: el.getAttribute('alt') ?? '',
          title: el.getAttribute('title'),
          width: cleanWidth(el.getAttribute('data-np-width')),
          crop: parseCropText(el.getAttribute('data-np-crop')),
        }),
      },
    ];
  },

  renderHTML({ node }) {
    const { src, alt, title, width, crop } = node.attrs as { src: string; alt: string; title: string | null; width: number | null; crop: Crop | null };
    return ['img', { 'data-np-src': src, alt, ...(title ? { title } : {}), ...(width ? { 'data-np-width': String(width) } : {}), ...(crop ? { 'data-np-crop': cropText(crop) } : {}) }];
  },

  parseMarkdown(token) {
    const t = token as { href?: string; text?: string; title?: string | null };
    const sized = SIZED_ALT.exec(t.text ?? '');
    const width = sized ? cleanWidth(sized[2]) : null;
    const { alt, crop } = splitCrop(width ? sized![1]! : (t.text ?? ''));
    return { type: 'image', attrs: { src: t.href ?? '', alt, title: t.title ?? null, width, crop } };
  },

  renderMarkdown(node) {
    const { src, alt, title } = (node.attrs ?? {}) as { src?: string; alt?: string; title?: string | null };
    if (!src) return '';
    const width = cleanWidth(node.attrs?.width);
    const crop = cleanCrop(node.attrs?.crop);
    return `![${escapeAlt(alt ?? '')}${crop ? `|crop:${cropText(crop)}` : ''}${width ? `|${width}` : ''}](${markdownTarget(src)}${title ? ` "${title.replace(/"/g, '\\"')}"` : ''})`;
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      // the box is the node: it is exactly as big as the picture, so the corner handle sits on the picture's corner
      const box = document.createElement('span');
      box.className = 'np-image-box';
      const img = document.createElement('img');
      img.className = 'np-image';
      img.draggable = true;
      // the window a cropped picture is seen through; not there for layout otherwise
      const frame = document.createElement('span');
      frame.className = 'np-image-frame';
      frame.append(img);
      const handle = document.createElement('span');
      handle.className = 'np-image-handle';
      handle.contentEditable = 'false';
      box.append(frame, handle);
      let shownCrop: Crop | null = null;
      let cropping: CropFrame | null = null;
      const size = (width: number | null) => {
        const { naturalWidth: nw, naturalHeight: nh } = img;
        const c = img.dataset.state === 'ready' && nw && nh ? shownCrop : null;
        if (!c) {
          delete frame.dataset.cropped;
          frame.removeAttribute('style');
          img.style.margin = '';
          img.style.width = width ? `${width}px` : '';
          return;
        }
        frame.dataset.cropped = '';
        frame.style.width = `${width ?? Math.round((nw * c.w) / 100)}px`;
        frame.style.aspectRatio = `${(nw * c.w) / (nh * c.h)}`;
        img.style.width = `${10000 / c.w}%`;
        // a margin in percent counts from the width of the frame, the top one too
        img.style.margin = `${(-100 * c.y * nh) / (c.w * nw)}% 0 0 ${(-100 * c.x) / c.w}%`;
      };
      // the crop needs the picture's proportions
      img.addEventListener('load', () => {
        if (!cropping) size(shownWidth);
      });
      // Double click: the whole picture comes back under a frame to drag, and the part inside it is kept.
      box.addEventListener('dblclick', (e) => {
        const labels = this.options.cropLabels();
        const { naturalWidth: nw, naturalHeight: nh } = img;
        if (!labels || !editor.isEditable || cropping || e.target === handle || img.dataset.state !== 'ready' || !nw || !nh) return;
        e.preventDefault();
        const before = shownCrop;
        const scale = scaleOf(box);
        const limit = (box.parentElement?.getBoundingClientRect().width ?? 0) / scale || MAX_IMAGE_WIDTH;
        const shown = box.getBoundingClientRect().width / scale || nw;
        // how wide all of the picture is at the size its part shows now: what is kept stays that size
        const whole = (shown * 100) / (before?.w ?? 100);
        shownCrop = null;
        // a small one is shown bigger while it is cropped, or the grips would cover it
        size(Math.round(Math.min(Math.max(whole, Math.min(nw, 320)), limit, (window.innerHeight * 0.7 * nw) / nh)));
        box.dataset.cropping = '';
        img.draggable = false;
        cropping = openCropFrame(box, before, labels, (crop, focus) => {
          cropping = null;
          delete box.dataset.cropping;
          img.draggable = true;
          shownCrop = before;
          size(shownWidth);
          if (editor.isDestroyed) return;
          const pos = getPos();
          const now = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null;
          const same = crop === undefined || (crop ? cropText(crop) : '') === (before ? cropText(before) : '');
          if (!same && typeof pos === 'number' && now?.type.name === 'image') {
            const ownSize = Math.abs(whole - nw) <= 1 || (!crop && whole >= limit - 1);
            const width = ownSize ? null : cleanWidth(Math.max(MIN_IMAGE_WIDTH, Math.min(limit, (whole * (crop?.w ?? 100)) / 100)));
            const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...now.attrs, crop, width });
            // a press elsewhere in the note puts the caret there itself
            if (focus) tr.setSelection(NodeSelection.create(tr.doc, pos));
            // a step of its own to undo, even right after a resize
            editor.view.dispatch(closeHistory(tr));
          }
          if (focus) editor.view.focus();
        });
      });
      const save = (width: number | null) => {
        const pos = getPos();
        if (typeof pos !== 'number') return;
        const now = editor.state.doc.nodeAt(pos);
        if (!now || now.type.name !== 'image' || now.attrs.width === width) return;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...now.attrs, width }));
      };
      // Drag the corner: the picture follows the pointer, and the note is written once, on release.
      handle.addEventListener('pointerdown', (down) => {
        if (!editor.isEditable || down.button !== 0) return;
        down.preventDefault();
        const startX = down.clientX;
        const scale = scaleOf(box);
        const startWidth = (frame.dataset.cropped === undefined ? img : frame).getBoundingClientRect().width / scale;
        const limit = (box.parentElement?.getBoundingClientRect().width ?? 0) / scale || MAX_IMAGE_WIDTH;
        let width: number | null = null;
        handle.setPointerCapture?.(down.pointerId);
        box.dataset.resizing = '';
        const move = (e: PointerEvent) => {
          width = cleanWidth(Math.max(MIN_IMAGE_WIDTH, Math.min(limit, startWidth + (e.clientX - startX) / scale)));
          size(width);
        };
        const end = (e: PointerEvent) => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', end);
          handle.removeEventListener('pointercancel', end);
          delete box.dataset.resizing;
          if (e.type === 'pointerup' && width) save(width);
          else size(shownWidth);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', end);
        handle.addEventListener('pointercancel', end);
      });
      // back to the picture's own size
      handle.addEventListener('dblclick', (e) => {
        e.preventDefault();
        if (editor.isEditable) save(null);
      });
      let shownWidth: number | null = null;
      let shown: string | null = null;
      // only what the host reported about another device: a picture that is just being read says nothing
      let waited: 'loading' | 'missing' | undefined;
      // the box, with its status read out too: an <img> is spoken by its alt text, so the label carries the status
      const showBox = () => {
        const status = waited && shown && STORED_IMAGE.test(shown) ? this.options.pictureStatus()[waited] : undefined;
        img.src = placeholderImage(img.alt, status);
        img.setAttribute('aria-label', status ? `${img.alt}. ${status}` : img.alt);
      };
      const set = (state: 'loading' | 'ready' | 'missing', url?: string) => {
        img.dataset.state = state;
        if (url) {
          img.src = url;
          img.removeAttribute('aria-label');
        } else {
          showBox();
        }
      };
      let retry: ReturnType<typeof setTimeout> | undefined;
      const ask = (src: string, tries: number) => {
        clearTimeout(retry);
        const stale = () => gone || shown !== src || img.dataset.state === 'ready';
        const tell = (state: PictureWait) => {
          // a retry that waits again keeps saying where to get it, or the box would flip at every try
          if (stale() || (state === 'waiting' && waited === 'missing')) return;
          waited = state === 'missed' ? 'missing' : 'loading';
          showBox();
        };
        const answer = (url: string | null) => {
          if (stale()) return;
          if (url) return set('ready', url);
          if (waited === 'loading') waited = undefined;
          set('missing');
          const wait = IMAGE_RETRY_MS[tries];
          // a web address is never loaded, so there is nothing to wait for
          if (wait === undefined || /^https?:/i.test(src)) return;
          clearTimeout(retry);
          retry = setTimeout(() => ask(src, tries + 1), wait);
        };
        this.options.resolve?.(src, tell).then(answer, () => answer(null));
      };
      // back at the window or back online: a good moment to look again, also after the last try
      const again = () => {
        if (shown && img.dataset.state === 'missing' && !/^https?:/i.test(shown)) ask(shown, 0);
      };
      window.addEventListener('focus', again);
      window.addEventListener('online', again);
      let gone = false;
      const show = (src: string, alt: string, title: string | null) => {
        const renamed = img.alt !== alt;
        img.alt = alt;
        if (title) img.title = title;
        else img.removeAttribute('title');
        if (src === shown) {
          // the box carries the name
          if (renamed && img.dataset.state !== 'ready') showBox();
          return;
        }
        shown = src;
        waited = undefined;
        clearTimeout(retry);
        img.setAttribute('data-np-src', src);
        if (DIRECT_IMAGE.test(src)) return set('ready', src);
        if (!this.options.resolve) return set('missing');
        set('loading');
        ask(src, 0);
      };
      const read = (n: PMNode) => {
        show(String(n.attrs.src ?? ''), String(n.attrs.alt ?? ''), (n.attrs.title as string | null) ?? null);
        shownWidth = cleanWidth(n.attrs.width);
        shownCrop = cleanCrop(n.attrs.crop);
        size(shownWidth);
      };
      let current = node;
      read(node);
      return {
        dom: box,
        update: (next) => {
          if (next.type.name !== 'image') return false;
          if (cropping) {
            // redrawn for another reason (the selection, say): the frame stays. Changed elsewhere: it is out of date.
            if (next.eq(current)) return true;
            cropping.close();
          }
          current = next;
          read(next);
          return true;
        },
        // the handle is ours: ProseMirror must not start a text selection or a drag of the picture from it
        stopEvent: (e) => e.target === handle || !!cropping?.contains(e.target),
        destroy: () => {
          gone = true;
          clearTimeout(retry);
          window.removeEventListener('focus', again);
          window.removeEventListener('online', again);
          cropping?.close();
        },
        // the width set while dragging is not an edit of the note
        ignoreMutation: () => true,
      };
    };
  },
});

/** A page starts between the blocks of the note itself, never inside a list, a toggle or a table. */
const NotepadDocument = Node.create({
  name: 'doc',
  topNode: true,
  content: '(block | page)+',
  renderMarkdown: (node, h) => (node.content ? h.renderChildren(node.content, '\n\n') : ''),
});

export interface CreateExtensionsOptions {
  /** A function lets the host change the text later (then call `refreshPlaceholder`). */
  placeholder?: string | (() => string);
  /** How pictures in the note get their bytes. Without it a picture shows as its alt text. */
  resolveImage?: ResolveImage;
  /** Text of an empty toggle title. */
  togglePlaceholder?: () => string;
  /** Spoken name of a toggle's arrow. */
  toggleLabel?: () => string;
  /** Written on a page break. */
  pageBreakLabel?: () => string;
  /** Texts of the crop frame. Without them a picture cannot be cropped here (it still shows as cropped elsewhere). */
  cropLabels?: () => CropLabels | undefined;
  /** Texts under a picture's name while it has no bytes; without them the box shows the name alone. */
  pictureStatus?: () => PictureStatus;
}

export function createExtensions({ placeholder, resolveImage, togglePlaceholder, toggleLabel, pageBreakLabel, cropLabels, pictureStatus }: CreateExtensionsOptions = {}): Extensions {
  return [
    // StarterKit v3 already brings: headings (# ), bullet/ordered lists, code block
    // (```), horizontal rule (---), bold/italic/strike/code, link (typed and pasted URLs), undo/redo,
    // and the list keymap (Enter continues, Enter on an empty item leaves, Tab / Shift+Tab indent).
    StarterKit.configure({
      // Underline stays on (Cmd+U): Markdown has no underline, so it is saved as `<u>text</u>`, which TipTap
      // reads back as the same mark.
      // Replaced below by versions that serialize more carefully (see NotepadLink / NotepadParagraph / NotepadCode),
      // or typed differently (NotepadQuote).
      blockquote: false,
      code: false,
      document: false,
      link: false,
      paragraph: false,
      // The trailing empty paragraph it keeps after a list or code block would be saved as an
      // extra blank line, so a document would grow every time it was saved and reloaded.
      // Enter on an empty item, a triple Enter in a code block and `---` already let you leave a block.
      trailingNode: false,
    }),
    NotepadDocument,
    NotepadParagraph,
    PageBreak.configure(pageBreakLabel ? { label: pageBreakLabel } : {}),
    NotepadQuote,
    ToggleTitle,
    Toggle.configure({ ...(togglePlaceholder ? { titlePlaceholder: togglePlaceholder } : {}), ...(toggleLabel ? { buttonLabel: toggleLabel } : {}) }),
    NotepadLink.configure({ openOnClick: false, autolink: true, linkOnPaste: true }),
    NotepadHighlight,
    // after the link so a code span is written inside it: [`x`](url)
    NotepadCode,
    TaskList,
    TaskItem.configure({ nested: true }),
    TaskInList,
    Typography.configure(TYPOGRAPHY_OPTIONS),
    DoubleArrow,
    NotepadTable.configure({ resizable: false, renderWrapper: true }),
    TableRow,
    NotepadTableHeader,
    NotepadTableCell,
    NotepadImage.configure({ resolve: resolveImage ?? null, ...(cropLabels ? { cropLabels } : {}), ...(pictureStatus ? { pictureStatus } : {}) }),
    Placeholder.configure({ placeholder: placeholder ?? '' }),
    // A parser of its own: TipTap registers our syntax on the instance it is given, and the default one is shared
    // with everything else on the page (and would collect another copy for every note opened).
    Markdown.configure({ marked: new Marked() as unknown as typeof marked }),
  ];
}

// The A4 view: the note on a sheet as wide as the paper, with the print's own size of text and colours, and dashed
// lines where it will be cut into pages when it becomes a PDF. Where the window is narrower than the paper, the sheet
// is drawn smaller as a whole, so every line still ends where it does on paper.
//
// The note is laid out once more, out of sight, exactly as print.ts prints it, but in columns as tall as the text of
// an A4 page: browsers cut text into columns by the same rules as into pages, so the cuts are the real ones. The
// first thing of every column is then looked up in the note on screen.
import type { Editor, JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { A4_POINTS, type EditorTheme, type PageLabels } from './bridge.js';
import { isPicture, pageStops, PAPER_CSS, paperVars, renderPrintBody, TEXT_WIDTH } from './print.js';

export interface PageGuideOptions {
  /** The editor's stylesheet (styles.css) as text. */
  css: string;
  /** The theme and zoom the note is printed with (see `PrintOptions`): they decide where a line ends. */
  theme?: EditorTheme;
  zoom?: number;
  labels: PageLabels;
}

/** Wait this long after an edit before the pages are worked out again. */
export const PAGE_GUIDE_MS = 400;

const TEXT_HEIGHT = ((A4_POINTS.height - 2 * A4_POINTS.marginY) * 96) / 72;
const COLUMN_GAP = 100;
/** The sheet's margins and width in CSS pixels. */
const MARGIN_X = (A4_POINTS.marginX * 96) / 72;
const MARGIN_Y = (A4_POINTS.marginY * 96) / 72;
const SHEET_WIDTH = TEXT_WIDTH + 2 * MARGIN_X;
/** A page break keeps at least this height, so it can be seen and clicked. */
const MIN_BREAK = 14;

/** The first thing on a page: a block (`pageStops`), or a character or picture inside one. */
export interface PageStart {
  stop: string;
  at?: { char: number } | { picture: number };
  /** Which page starts here; the second is 1. */
  page: number;
}

/** The place in the document of a page start; null when the block is not there. */
export function startPosition(doc: PMNode, start: PageStart): number | null {
  const block = pageStops(doc).find((s) => s.key === start.stop);
  if (!block) return null;
  if (!block.node.isTextblock) return block.pos;
  const first = block.pos + 1;
  const { at } = start;
  if (!at) return first;
  let seen = 0;
  let found: number | null = null;
  block.node.forEach((child, offset) => {
    if (found !== null) return;
    if ('picture' in at) {
      if (isPicture(child) && seen++ === at.picture) found = first + offset;
    } else if (child.isText) {
      const length = child.text!.length;
      if (at.char < seen + length) found = first + offset + (at.char - seen);
      seen += length;
    }
  });
  return found ?? first;
}

/** The note as it would be printed, with each picture replaced by an empty one of the same size. */
function measuredMarkdown(editor: Editor): string {
  const sizes: ({ w: number; h: number } | null)[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!isPicture(node)) return;
    const dom = editor.view.nodeDOM(pos);
    const img = dom instanceof HTMLElement ? dom.querySelector<HTMLImageElement>('img.np-image') : null;
    const crop = node.attrs.crop as { w: number; h: number } | null;
    sizes.push(
      img?.dataset.state === 'ready' && img.naturalWidth > 0
        ? { w: Math.max(1, Math.round((img.naturalWidth * (crop?.w ?? 100)) / 100)), h: Math.max(1, Math.round((img.naturalHeight * (crop?.h ?? 100)) / 100)) }
        : null,
    );
  });
  let i = 0;
  const swap = (node: JSONContent): JSONContent => {
    if (node.type === 'image') {
      const size = sizes[i++];
      if (!size) return node;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size.w}" height="${size.h}"/>`;
      return { ...node, attrs: { ...node.attrs, crop: null, src: `data:image/svg+xml;base64,${btoa(svg)}` } };
    }
    return node.content ? { ...node, content: node.content.map(swap) } : node;
  };
  return editor.markdown?.serialize(swap(editor.getJSON())) ?? '';
}

/** Lays the printed note out in page-high columns and reads what each column after the first starts with. */
async function findPageStarts(markdown: string, { css, theme, zoom = 1 }: PageGuideOptions): Promise<PageStart[]> {
  const { body, vars } = renderPrintBody({ markdown, theme, zoom, markStops: true });
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position: fixed; top: 0; left: -20000px; width: 0; height: 0; visibility: hidden; pointer-events: none;';
  // a shadow tree: the app's own styles stay out, its fonts are there
  const tree = host.attachShadow({ mode: 'open' });
  tree.innerHTML = `<style>:host { all: initial; }
${css}
${PAPER_CSS}
.np-root.np-columns { ${vars} width: ${TEXT_WIDTH}px; height: ${TEXT_HEIGHT}px; column-width: ${TEXT_WIDTH}px; column-gap: ${COLUMN_GAP}px; column-fill: auto; }
.np-columns .np-page-break { -webkit-column-break-after: always; break-after: column; }</style>
<div style="zoom: ${zoom}"><div class="np-root np-columns">${body}</div></div>`;
  document.body.append(host);
  try {
    // an empty picture has its size once it is read
    await Promise.all([...tree.querySelectorAll('img')].map((img) => img.decode?.().catch(() => undefined)));
    const box = tree.querySelector('.np-columns')!.getBoundingClientRect();
    if (!(box.width > 0)) return [];
    const step = (box.width * (TEXT_WIDTH + COLUMN_GAP)) / TEXT_WIDTH;
    const pageOf = (rect: DOMRect) => Math.floor((rect.left - box.left + 1) / step);
    const range = document.createRange();
    /** The page of the character at `i`, or of the next one that is drawn. */
    const charPage = (text: Text, i: number): number | null => {
      for (let k = i; k < text.length; k++) {
        range.setStart(text, k);
        range.setEnd(text, k + 1);
        const rect = [...range.getClientRects()].find((r) => r.width > 0);
        if (rect) return pageOf(rect);
      }
      return null;
    };
    const starts: PageStart[] = [];
    let page = 0;
    for (const el of tree.querySelectorAll<HTMLElement>('[data-np-stop]')) {
      const stop = el.dataset.npStop!;
      if (!stop.startsWith('text')) {
        const rect = el.getBoundingClientRect();
        const at = rect.width > 0 ? pageOf(rect) : page;
        if (at > page) {
          starts.push({ stop, page: at });
          page = at;
        }
        continue;
      }
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      let chars = 0;
      let pictures = 0;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n instanceof HTMLImageElement) {
          const rect = n.getBoundingClientRect();
          // what a folded toggle hides has no size
          const at = rect.width > 0 ? pageOf(rect) : page;
          if (at > page) {
            starts.push({ stop, at: { picture: pictures }, page: at });
            page = at;
          }
          pictures++;
        } else if (n instanceof Text) {
          let from = 0;
          for (;;) {
            // the first character on a later page: pages only go up within a text
            let lo = from;
            let hi = n.length;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if ((charPage(n, mid) ?? Infinity) > page) hi = mid;
              else lo = mid + 1;
            }
            const at = lo < n.length ? charPage(n, lo) : null;
            if (at === null) break;
            // the search stops on the blank before the word that moved
            while (lo < n.length - 1 && /\s/.test(n.data[lo]!)) lo++;
            starts.push({ stop, at: { char: chars + lo }, page: at });
            page = at;
            from = lo;
          }
          chars += n.length;
        }
      }
    }
    return starts;
  } finally {
    host.remove();
  }
}

interface Cut {
  pos: number;
  page: number;
}

/** Shows the note on paper with its page cuts, and keeps them right while it changes, until the returned function is called. */
export function showPageGuides(editor: Editor, options: PageGuideOptions): () => void {
  const { dom } = editor.view;
  const layer = document.createElement('div');
  layer.className = 'np-pages';
  layer.setAttribute('aria-hidden', 'true');
  let cuts: Cut[] = [];
  let known = false;
  let stopped = false;
  let run = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  /** The caret went to another page, which is only now where it belongs: the view goes after it. */
  let follow = false;
  const vars = { ...paperVars(options.theme), '--np-sheet-width': `${SHEET_WIDTH}px`, '--np-sheet-padding': `${MARGIN_Y}px ${MARGIN_X}px` };
  const OWN_VARS = ['--np-sheet-scale', '--np-sheet-left', '--np-sheet-height', '--np-sheet-rest'];
  let paper: HTMLElement | null = null;
  const breaks = () => dom.querySelectorAll<HTMLElement>(':scope > .np-page-break');

  const layPaper = (scroller: HTMLElement) => {
    if (paper === scroller) return;
    paper = scroller;
    scroller.dataset.paper = '';
    for (const [name, value] of Object.entries(vars)) scroller.style.setProperty(name, value);
    sizes?.observe(scroller);
  };
  const set = (name: string, value: string) => {
    if (paper!.style.getPropertyValue(name) !== value) paper!.style.setProperty(name, value);
  };

  const draw = () => {
    frame = 0;
    const scroller = editor.isDestroyed ? null : dom.parentElement;
    if (stopped || !scroller) return;
    layPaper(scroller);
    if (layer.parentElement !== scroller) scroller.append(layer);
    if (getComputedStyle(scroller).position === 'static') scroller.style.position = 'relative';
    const style = getComputedStyle(scroller);
    const room = scroller.clientWidth - parseFloat(style.paddingLeft || '0') - parseFloat(style.paddingRight || '0');
    const scale = room > 0 ? Math.min(1, room / SHEET_WIDTH) : 1;
    set('--np-sheet-scale', scale === 1 ? 'none' : `scale(${scale})`);
    set('--np-sheet-left', `${Math.max(0, Math.floor((room - SHEET_WIDTH * scale) / 2))}px`);

    const { doc } = editor.state;
    const here = cuts.filter(({ pos }) => pos <= doc.content.size);
    // a page break takes the rest of its page: the next one starts right under it
    let pageTop = dom.getBoundingClientRect().top + MARGIN_Y * scale;
    const past = [...here];
    doc.forEach((node, pos) => {
      if (node.type.name !== 'pageBreak') return;
      const el = editor.view.nodeDOM(pos);
      if (!(el instanceof HTMLElement)) return;
      while (past.length && past[0]!.pos <= pos) pageTop = Math.max(pageTop, startTop(editor, past.shift()!.pos).top);
      const used = (el.getBoundingClientRect().top - pageTop) / scale;
      const height = `${Math.max(MIN_BREAK, Math.round(TEXT_HEIGHT - used))}px`;
      if (el.style.height !== height) el.style.height = height;
      pageTop = el.getBoundingClientRect().bottom;
    });
    for (const { pos } of past) pageTop = Math.max(pageTop, startTop(editor, pos).top);
    // the last sheet is a whole one
    const sheet = dom.getBoundingClientRect();
    set('--np-sheet-height', `${Math.round((pageTop - sheet.top) / scale + TEXT_HEIGHT + MARGIN_Y)}px`);
    // drawn smaller, it still takes the room of its full size
    set('--np-sheet-rest', `${Math.round(dom.offsetHeight * (scale - 1))}px`);

    const outer = scroller.getBoundingClientRect();
    const top = outer.top - scroller.scrollTop;
    Object.assign(layer.style, { left: `${sheet.left - outer.left + scroller.scrollLeft}px`, right: 'auto', width: `${sheet.width}px` });
    const mark = (y: number, text: string, className: string) => {
      const line = document.createElement('div');
      line.className = className;
      line.style.top = `${Math.round(y - top)}px`;
      const label = document.createElement('span');
      label.textContent = text;
      line.append(label);
      return line;
    };
    const lines = here.map(({ pos, page }) => {
      const { top: y, gap } = startTop(editor, pos);
      return mark(y - gap, options.labels.page.replace('{n}', String(page + 1)), 'np-page-cut');
    });
    const last = dom.lastElementChild;
    if (known && last) lines.push(mark(last.getBoundingClientRect().bottom + 8, options.labels.total.replace('{n}', String((cuts.at(-1)?.page ?? 0) + 1)), 'np-page-total'));
    layer.replaceChildren(...lines);
    if (follow) {
      follow = false;
      editor.view.dispatch(editor.state.tr.scrollIntoView());
    }
  };
  const redraw = () => {
    if (!frame && !stopped) frame = requestAnimationFrame(draw);
  };

  const measure = async () => {
    const mine = ++run;
    const { doc } = editor.state;
    try {
      const starts = await findPageStarts(measuredMarkdown(editor), options);
      // the note changed meanwhile: another run is on its way
      if (stopped || mine !== run || editor.isDestroyed || !editor.state.doc.eq(doc)) return;
      cuts = starts.flatMap((s) => {
        const pos = startPosition(doc, s);
        return pos === null ? [] : [{ pos, page: s.page }];
      });
      known = true;
      redraw();
    } catch {
      // a help for the eye only: the note itself must not suffer
    }
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void measure(), PAGE_GUIDE_MS);
  };

  let broken = breaks().length;
  const onTransaction = ({ transaction }: { transaction: { docChanged: boolean; scrolledIntoView: boolean; mapping: { map(pos: number): number } } }) => {
    if (!transaction.docChanged) return;
    // until the pages are worked out again the lines move with the text
    cuts = cuts.map(({ pos, page }) => ({ pos: transaction.mapping.map(pos), page }));
    const now = breaks().length;
    if (now !== broken) {
      // a page was started or given back: that is to be seen at once
      broken = now;
      follow = transaction.scrolledIntoView;
      clearTimeout(timer);
      void measure();
    } else later();
    redraw();
  };
  editor.on('transaction', onTransaction);
  // a picture has its size once it is loaded (`load` does not bubble)
  dom.addEventListener('load', later, true);
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(redraw) : null;
  sizes?.observe(dom);
  if (dom.parentElement) layPaper(dom.parentElement);
  redraw();
  void measure();

  return () => {
    stopped = true;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    editor.off('transaction', onTransaction);
    dom.removeEventListener('load', later, true);
    sizes?.disconnect();
    layer.remove();
    breaks().forEach((el) => el.style.removeProperty('height'));
    if (paper) {
      delete paper.dataset.paper;
      for (const name of [...Object.keys(vars), ...OWN_VARS]) paper.style.removeProperty(name);
    }
  };
}

/** Where on the screen the page that starts at `pos` begins, and how far over it its line goes. */
function startTop(editor: Editor, pos: number): { top: number; gap: number } {
  const { view, state } = editor;
  const $pos = state.doc.resolve(pos);
  if ($pos.parentOffset > 0 || !$pos.parent.isTextblock) {
    const dom = view.nodeDOM(pos);
    return dom instanceof HTMLElement ? { top: dom.getBoundingClientRect().top, gap: 3 } : { top: view.coordsAtPos(pos, 1).top, gap: 0 };
  }
  const dom = view.nodeDOM($pos.before());
  if (!(dom instanceof HTMLElement)) return { top: view.coordsAtPos(pos, 1).top, gap: 0 };
  // a table is cut between its rows
  const row = dom.closest('tr');
  if (row) return { top: row.getBoundingClientRect().top, gap: 0 };
  const { top } = dom.getBoundingClientRect();
  // right under a page break there is nothing between
  return { top, gap: dom.previousElementSibling?.classList.contains('np-page-break') ? 0 : 4 };
}

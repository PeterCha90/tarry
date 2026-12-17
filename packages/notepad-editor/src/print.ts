// A note as a printable page: what the editor shows, laid out for A4 paper. The host hands the HTML to the
// platform's print engine (WebKit, WebView2, Android's WebView), which cuts it into pages and writes the PDF, so
// the text in the file stays text.
import { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { createExtensions } from './extensions.js';
import { A4_POINTS, type EditorTheme } from './bridge.js';

export interface PrintOptions {
  /** The note, its pictures already written into it as `data:` URLs (see `embedNoteImages`). */
  markdown: string;
  /** The editor's stylesheet (styles.css) as text. */
  css: string;
  /** The document's title, which a PDF reader may show. */
  title: string;
  /** Colours for white paper: the light theme, also when the app is dark. */
  theme?: EditorTheme;
  /** `@font-face` rules the theme's font needs. The page loads nothing from outside. */
  fontCss?: string;
  /**
   * Size of everything on the page, for an engine whose CSS pixel is not 1/96 inch on paper (iOS). The app sets the
   * page margins there, so any value but 1 leaves them out of the page.
   */
  zoom?: number;
}

/**
 * Paper does not scroll, and a block that is laid out as a flex box is not split between two pages in every engine:
 * it would be cut through a line or pushed whole to the next page. So the rows of a to-do list and the toggles are
 * plain blocks here, with the box or the arrow placed in their margin.
 *
 * The check box is drawn: a window that is not in front (the one that prints) shows the system's without its colour.
 * A table's rows are tables of their own (`data-rows`, see `fixColumns`): WebKit cuts through a row of a real one.
 */
export const PAPER_CSS = `
:root { color-scheme: light; }
html, body { margin: 0; padding: 0; height: auto; background: #fff; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.np-root { height: auto; overflow: visible; background: none; }
.np-root > div { min-height: 0; }
.np-root .ProseMirror { min-height: 0; padding: 0; }
.np-root p, .np-root li { orphans: 2; widows: 2; }
.np-root h1, .np-root h2, .np-root h3, .np-root .np-toggle[data-open='true'] > .np-toggle-content > .np-toggle-title { break-after: avoid; break-inside: avoid; }
.np-root pre { overflow: visible; white-space: pre-wrap; overflow-wrap: anywhere; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.np-root .tableWrapper { overflow: visible; }
.np-root table { max-width: 100%; border-collapse: separate; border-spacing: 0; border-left: 1px solid var(--_border); }
.np-root th, .np-root td { min-width: 0; border-left: 0; border-top: 0; }
.np-root tr:first-child > * { border-top: 1px solid var(--_border); }
.np-root table[data-rows], .np-root table[data-rows] > tbody { display: block; }
.np-root table[data-rows] { border-left: 0; }
.np-root table[data-rows] colgroup { display: none; }
.np-root table[data-rows] tr { display: table; table-layout: fixed; border-spacing: 0; break-inside: avoid; }
/* every row has its upper line, laid over the one before, so the first on a page has one too */
.np-root table[data-rows] tr > * { border-top: 1px solid var(--_border); }
.np-root table[data-rows] tr + tr { margin-top: -1px; }
.np-root table[data-rows] tr > * { box-sizing: border-box; }
.np-root table[data-rows] tr > :first-child { border-left: 1px solid var(--_border); }
/* not empty: WebKit makes one page of two breaks in a row with nothing in them */
.np-root .np-page-break { height: 1px; margin: 0; break-after: page; }
.np-root .np-page-break::before, .np-root .np-page-break::after { content: none; }
.np-root tr, .np-root .np-image-box { break-inside: avoid; }
.np-root img.np-image { max-height: 235mm; object-fit: contain; object-position: left top; }
.np-root .np-toggle { display: block; position: relative; padding-left: 1.65em; }
.np-root .np-toggle-button { position: absolute; left: 0; top: 0; }
.np-root .np-toggle-button::before { transition: none; }
.np-root ul[data-type='taskList'] > li { display: block; position: relative; padding-left: 1.65em; }
.np-root ul[data-type='taskList'] > li > label { position: absolute; left: 0; top: 0; }
.np-root ul[data-type='taskList'] input[type='checkbox'] { -webkit-appearance: none; appearance: none; box-sizing: border-box; width: 1em; height: 1em; border: 1px solid var(--_muted); border-radius: 3px; background: #fff; }
.np-root ul[data-type='taskList'] input[type='checkbox'][checked] { border-color: var(--_accent); background: var(--_accent) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='m3.5 8.5 3 3 6-7' fill='none' stroke='white' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 100% no-repeat; }
`;

const VARS: Record<Exclude<keyof EditorTheme, 'fontSize'>, string> = {
  text: '--np-text',
  muted: '--np-muted',
  accent: '--np-accent',
  border: '--np-border',
  surface: '--np-surface',
  codeBg: '--np-code-bg',
  font: '--np-font',
  mono: '--np-mono',
};

/** The CSS variables a note on paper is drawn with. */
export function paperVars(theme: EditorTheme = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, name] of Object.entries(VARS)) {
    const value = theme[key as keyof typeof VARS];
    if (value) out[name] = value;
  }
  out['--np-font-size'] = `${theme.fontSize ?? 15}px`;
  return out;
}

const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** Nothing in a stylesheet may end the `<style>` it sits in. */
const styleText = (s: string): string => s.replace(/<\/style/gi, '<\\/style');

/** The width of the text on the page in CSS pixels (1/96 inch). `zoom` only makes up for an engine with bigger ones. */
export const TEXT_WIDTH = Math.floor(((A4_POINTS.width - 2 * A4_POINTS.marginX) * 96) / 72);

/** Gives the cells of `to` the column widths `from` has on screen, narrowed when the table is wider than the paper. */
function fixColumns(from: HTMLTableElement, to: HTMLTableElement, zoom: number): void {
  const widths = [...(from.rows[0]?.cells ?? [])].map((cell) => cell.getBoundingClientRect().width).map((w) => (w > 0 ? Math.ceil(w / zoom) + 1 : 0)); // a hair more, or a word that just fits wraps
  const total = widths.reduce((a, b) => a + b, 0);
  // no layout to read (a hidden page): the table stays an ordinary one
  if (!(total > 0) || [...from.rows].some((row) => row.cells.length !== widths.length)) return;
  const fit = Math.min(1, (TEXT_WIDTH - 2) / total);
  to.dataset.rows = '';
  to.removeAttribute('style');
  for (const row of to.rows) {
    row.style.width = `${(total * fit).toFixed(2)}px`;
    [...row.cells].forEach((cell, i) => (cell.style.width = `${(widths[i]! * fit).toFixed(2)}px`));
  }
}

export const isPicture = (n: PMNode) => n.type.name === 'image';

/** A place where a page can start. */
export interface Stop {
  node: PMNode;
  pos: number;
  /** The same in the note and in what is printed of it, although Markdown may drop an empty line here and there. */
  key: string;
}

/** Every text block, empty line and page break, in reading order. */
export function pageStops(doc: PMNode): Stop[] {
  const out: Stop[] = [];
  let texts = 0;
  let breaks = 0;
  let blanks = 0;
  doc.descendants((node, pos) => {
    if (node.type.name === 'pageBreak') {
      out.push({ node, pos, key: `break${breaks++}` });
      blanks = 0;
    }
    if (!node.isTextblock) return true;
    let picture = false;
    node.forEach((child) => void (picture ||= isPicture(child)));
    if (picture || node.textContent.trim() !== '') {
      out.push({ node, pos, key: `text${texts++}` });
      blanks = 0;
    } else {
      out.push({ node, pos, key: `blank${texts}.${breaks}.${blanks++}` });
    }
    return false;
  });
  return out;
}

/** The note's own part of the page, and the CSS variables it is drawn with. Needs a DOM. */
export function renderPrintBody({ markdown, theme = {}, zoom = 1, markStops = false }: Pick<PrintOptions, 'markdown' | 'theme' | 'zoom'> & {
  /** Writes the keys of `pageStops` into the page (`data-np-stop`), for pageGuides.ts. */
  markStops?: boolean;
}): { body: string; vars: string } {
  const vars = Object.entries(paperVars(theme)).map(([name, value]) => `${name}: ${value};`);
  vars.push('--np-padding: 0;');
  // laid out out of sight, as wide as the paper, to read the widths of table columns; in the size the engine draws,
  // because Apple's fonts set small text wider
  const host = document.createElement('div');
  host.className = 'np-root';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `${vars.join(' ')} --np-font-size: ${(theme.fontSize ?? 15) * zoom}px; position: fixed; top: 0; left: -10000px; width: ${TEXT_WIDTH * zoom}px; height: auto; visibility: hidden; pointer-events: none;`;
  document.body.append(host);
  // the same editor that shows the note draws it once more, so the two cannot drift apart
  const editor = new Editor({
    element: host,
    extensions: createExtensions({ togglePlaceholder: () => '' }),
    content: markdown,
    contentType: 'markdown',
    editable: false,
  });
  try {
    if (markStops) {
      pageStops(editor.state.doc).forEach(({ pos, key }) => {
        const dom = editor.view.nodeDOM(pos);
        if (dom instanceof HTMLElement) dom.dataset.npStop = key;
      });
    }
    const page = editor.view.dom.cloneNode(true) as HTMLElement;
    page.removeAttribute('contenteditable');
    page.removeAttribute('tabindex');
    page.querySelectorAll('.np-image-handle').forEach((el) => el.remove());
    page.querySelectorAll('[contenteditable]').forEach((el) => el.removeAttribute('contenteditable'));
    // an empty note's hint is not part of the note
    page.querySelectorAll('.is-editor-empty').forEach((el) => el.classList.remove('is-editor-empty'));
    // a ticked box is a property, which is not written out
    const boxes = editor.view.dom.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    page.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((el, i) => el.toggleAttribute('checked', boxes[i]!.checked));
    const tables = editor.view.dom.querySelectorAll('table');
    page.querySelectorAll('table').forEach((el, i) => fixColumns(tables[i]!, el, zoom));
    return { body: page.outerHTML, vars: vars.join(' ') };
  } finally {
    editor.destroy();
    host.remove();
  }
}

/** The whole page as HTML that needs no script and no network. Needs a DOM. */
export function renderPrintHtml({ markdown, css, title, theme = {}, fontCss = '', zoom = 1 }: PrintOptions): string {
  const { body, vars } = renderPrintBody({ markdown, theme, zoom });
  // iOS, the one that needs a zoom, gets its margins from the app and would add these to them
  // macOS lays a page out 1.25 times as wide as the paper's text, not 1.33, unless something on it is wider: without
  // the fixed width a note of plain text would come out larger than one with a table
  const sheetCss = zoom === 1 ? `@page { size: A4; margin: ${A4_POINTS.marginY}pt ${A4_POINTS.marginX}pt; } .np-root { width: ${TEXT_WIDTH}px; }` : `body { zoom: ${zoom}; }`;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
<title>${escapeHtml(title)}</title>
<style>${styleText(`${fontCss}\n${css}\n${PAPER_CSS}\n:root { ${vars} }\n${sheetCss}`)}</style>
</head>
<body>
<div class="np-root">${body}</div>
</body>
</html>
`;
}

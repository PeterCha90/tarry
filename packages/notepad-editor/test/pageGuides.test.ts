import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createExtensions } from '../src/extensions.js';
import { setMarkdown } from '../src/markdown.js';
import { showPageGuides, startPosition } from '../src/pageGuides.js';
import { pageStops, renderPrintBody } from '../src/print.js';

const PIXEL = 'data:image/png;base64,iVBORw0KGgo=';
let editor: Editor;
const open = (markdown: string) => {
  const host = document.createElement('div');
  document.body.append(host);
  editor = new Editor({ element: host, extensions: createExtensions({}) });
  setMarkdown(editor, markdown);
  return editor;
};
afterEach(() => {
  editor.destroy();
  document.body.replaceChildren();
});

const NOTE = `# Title\n\nfirst **bold** words\n\n> [!toggle]- Folded\n> hidden\n\n- one\n  - two\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n![cat](${PIXEL})\n\nend`;

describe('where the pages begin', () => {
  it('counts the same blocks in the note and in what is printed', () => {
    const { doc } = open(NOTE).state;
    const page = document.createElement('div');
    page.innerHTML = renderPrintBody({ markdown: NOTE, markStops: true }).body;
    const marked = [...page.querySelectorAll<HTMLElement>('[data-np-stop]')];
    const printed = marked.map((el) => el.textContent);
    expect(printed).toEqual(pageStops(doc).map((b) => b.node.textContent));
    expect(marked.map((el) => el.dataset.npStop)).toEqual(pageStops(doc).map((b) => b.key));
    expect(printed).toContain('two');
  });

  it('finds a character past bold text, and a picture', () => {
    const { doc } = open(NOTE).state;
    const blocks = pageStops(doc);
    const text = startPosition(doc, { stop: 'text1', at: { char: 'first bold '.length }, page: 1 })!;
    expect(doc.textBetween(text, text + 5)).toBe('words');
    const picture = blocks.find((b) => b.node.firstChild?.type.name === 'image')!.key;
    expect(doc.nodeAt(startPosition(doc, { stop: picture, at: { picture: 0 }, page: 1 })!)!.type.name).toBe('image');
    expect(startPosition(doc, { stop: 'text99', page: 1 })).toBeNull();
  });

  it('leaves nothing behind when switched off, and never touches the note', () => {
    const e = open(NOTE);
    const before = e.getMarkdown();
    const stop = showPageGuides(e, { css: '', labels: { page: '{n}', total: '{n}' } });
    stop();
    expect(document.querySelector('.np-pages')).toBeNull();
    expect(e.getMarkdown()).toBe(before);
  });
});

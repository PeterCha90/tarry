import type { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { PAGE_BREAK_HTML } from '../src/pageBreak.js';
import { renderPrintHtml } from '../src/print.js';
import { blocks, getMarkdown, makeEditor, press, type } from './helpers.js';

let editor: Editor;
afterEach(() => editor.destroy());
const caret = (text: string, offset = 0) => {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(text)) at = pos + node.text!.indexOf(text) + offset;
  });
  editor.commands.setTextSelection(at);
};
const next = () => press(editor, 'Enter', { ctrlKey: true });
const B = PAGE_BREAK_HTML;

describe('a page started by hand', () => {
  it('comes back from Markdown, with the empty lines around it', () => {
    for (const md of [`a\n\n${B}\n\nb`, `a\n\n${B}\n\n${B}\n\nb`, `a\n\n${B}\n\n\n\n&nbsp;\n\nb`, `a\n\n\n\n${B}\n\n# b`]) {
      editor = makeEditor(md);
      expect(getMarkdown(editor)).toBe(md);
      expect(blocks(editor)).toContain('pageBreak');
      editor.destroy();
    }
    editor = makeEditor(`- a\n\n${B}\n\n- b`);
    expect(blocks(editor)).toEqual(['bulletList', 'pageBreak', 'bulletList']);
  });

  it('at the end of a line: the writing goes on at the top of the next page', () => {
    editor = makeEditor('a\n\nb');
    caret('a', 1);
    expect(next()).toBe(true);
    type(editor, 'new');
    expect(getMarkdown(editor)).toBe(`a\n\n${B}\n\nnew\n\nb`);
  });

  it('at the start and in the middle of a line: the rest moves', () => {
    editor = makeEditor('a\n\nbig word');
    caret('big');
    next();
    expect(getMarkdown(editor)).toBe(`a\n\n${B}\n\nbig word`);
    caret('word');
    next();
    type(editor, 'x');
    expect(getMarkdown(editor)).toBe(`a\n\n${B}\n\nbig \n\n${B}\n\nxword`);
  });

  it('on an empty line: that line is the first of the page', () => {
    editor = makeEditor('');
    next();
    type(editor, 'x');
    expect(getMarkdown(editor)).toBe(`${B}\n\nx`);
  });

  it('cuts a list between its items and keeps counting', () => {
    editor = makeEditor('1. a\n2. b\n3. c');
    caret('b', 1);
    next();
    expect(getMarkdown(editor)).toBe(`1. a\n2. b\n\n${B}\n\n3. c`);
    expect(editor.state.selection.$from.parent.textContent).toBe('c');
  });

  it('never cuts inside a table, a toggle, a quote, code or a nested list', () => {
    for (const [md, at] of [['| a | b |\n| --- | --- |\n| 1 | 2 |', '1'], ['> [!toggle]+ t\n> in', 'in'], ['> q one', 'one'], ['```\ncode x\n```', 'x']] as const) {
      editor = makeEditor(`${md}\n\nend`);
      const first = blocks(editor)[0];
      caret(at);
      next();
      expect(blocks(editor)).toEqual([first, 'pageBreak', 'paragraph', 'paragraph']);
      editor.destroy();
    }
    editor = makeEditor('- a\n  - b\n  - c\n- d');
    caret('b', 1);
    next();
    editor.state.doc.check();
    expect(getMarkdown(editor)).toBe(`- a\n  - b\n  - c\n\n${B}\n\n- d`);
  });

  it('still folds a toggle from its title', () => {
    editor = makeEditor('> [!toggle]+ t\n> in');
    caret('t');
    next();
    expect(blocks(editor)).toEqual(['toggle']);
    expect(getMarkdown(editor)).toContain('[!toggle]- t');
  });

  it('Backspace at the top of the page takes it back', () => {
    editor = makeEditor(`a\n\n${B}\n\nb`);
    caret('b');
    press(editor, 'Backspace');
    expect(getMarkdown(editor)).toBe('a\n\nb');
  });

  it('is in the printed page', () => {
    editor = makeEditor('');
    expect(renderPrintHtml({ markdown: `a\n\n${B}\n\nb`, css: '', title: 't' })).toContain('<div class="np-page-break"');
  });

  it('prints as wide as the paper, whatever is in the note', () => {
    editor = makeEditor('');
    expect(renderPrintHtml({ markdown: 'a', css: '', title: 't' })).toContain('.np-root { width: 657px; }');
  });
});

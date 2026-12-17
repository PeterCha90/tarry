import type { Node as PMNode } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import { editorState, runCommand } from '../src/commands.js';
import { TYPOGRAPHY_OPTIONS } from '../src/extensions.js';
import { blocks, getMarkdown, makeEditor, press, type } from './helpers.js';

describe('typing shortcuts (input rules driven through handleTextInput)', () => {
  it.each([
    ['- ', 'bulletList'],
    ['* ', 'bulletList'],
    ['1. ', 'orderedList'],
    ['[ ] ', 'taskList'],
    ['[] ', 'taskList'],
    ['| ', 'blockquote'],
    ['> ', 'toggle'],
    ['```ts ', 'codeBlock'],
    ['---', 'horizontalRule'],
  ])('"%s" at line start makes a %s', (typed, node) => {
    const editor = makeEditor();
    type(editor, typed);
    expect(blocks(editor)).toContain(node);
  });

  it.each([
    ['# ', 1],
    ['## ', 2],
    ['### ', 3],
  ])('"%s" makes a level %i heading', (typed, level) => {
    const editor = makeEditor();
    type(editor, `${typed}Hi`);
    expect(editor.getJSON().content?.[0]).toMatchObject({ type: 'heading', attrs: { level } });
    expect(getMarkdown(editor)).toBe(`${typed}Hi`);
  });

  it('turns "- hello" into a bullet list that saves as Markdown', () => {
    const editor = makeEditor();
    type(editor, '- hello');
    expect(getMarkdown(editor)).toBe('- hello');
  });

  it('turns "[ ] " into an unchecked task item', () => {
    const editor = makeEditor();
    type(editor, '[ ] buy milk');
    expect(editor.getJSON().content?.[0]?.content?.[0]).toMatchObject({ type: 'taskItem', attrs: { checked: false } });
    expect(getMarkdown(editor)).toBe('- [ ] buy milk');
  });

  it('turns "[ ] " typed inside a bullet into a task item, leaving the neighbours alone', () => {
    const editor = makeEditor('- a\n- b\n- c');
    // caret at the start of "b"
    const bPos = editor.state.doc.textContent.indexOf('b');
    let pos = 0;
    editor.state.doc.descendants((node: PMNode, p: number) => {
      if (node.isText && node.text === 'b') pos = p;
    });
    expect(bPos).toBeGreaterThan(0);
    editor.commands.setTextSelection(pos);
    type(editor, '[ ] ');
    expect(blocks(editor)).toEqual(['bulletList', 'taskList', 'bulletList']);
    expect(getMarkdown(editor)).toBe('- a\n\n- [ ] b\n\n- c');
    // and the caret is in the task item, so typing continues there
    type(editor, 'X');
    expect(getMarkdown(editor)).toContain('- [ ] Xb');
  });

  it('turns "[] " typed in the first bullet into a task item', () => {
    const editor = makeEditor();
    type(editor, '- ');
    type(editor, '[] x');
    expect(blocks(editor)).toEqual(['taskList']);
    expect(getMarkdown(editor)).toBe('- [ ] x');
  });

  it('applies inline marks as they are closed', () => {
    const editor = makeEditor();
    type(editor, '**bold** *it* ~~gone~~ `code`');
    expect(getMarkdown(editor)).toBe('**bold** *it* ~~gone~~ `code`');
  });

  it.each([
    ['a -> b', 'a → b'],
    ['a <- b', 'a ← b'],
    ['a => b', 'a ⇒ b'],
    ['wait...', 'wait…'],
  ])('replaces symbols: "%s"', (typed, expected) => {
    const editor = makeEditor();
    type(editor, typed);
    expect(editor.state.doc.textContent).toBe(expected);
  });

  it('leaves "--" alone so "---" stays typable', () => {
    const editor = makeEditor();
    type(editor, 'a -- b');
    expect(editor.state.doc.textContent).toBe('a -- b');
  });

  it('keeps straight quotes', () => {
    const editor = makeEditor();
    type(editor, `"hi" and 'there'`);
    expect(editor.state.doc.textContent).toBe(`"hi" and 'there'`);
  });

  it('does not touch 2*3, (c), 1/2 or != either', () => {
    const editor = makeEditor();
    type(editor, '2*3 (c) 1/2 != x');
    expect(editor.state.doc.textContent).toBe('2*3 (c) 1/2 != x');
  });

  it('switches every Typography rule off except the three we want', () => {
    const on = Object.entries(TYPOGRAPHY_OPTIONS).filter(([, v]) => v !== false).map(([k]) => k);
    expect(on.sort()).toEqual(['ellipsis', 'leftArrow', 'rightArrow']);
  });

  it('turns a typed URL into a link', () => {
    const editor = makeEditor();
    type(editor, 'see https://example.com ');
    // autolink runs on a space/Enter transaction inside the browser; assert it through the mark's presence
    const marks = JSON.stringify(editor.getJSON());
    expect(marks).toContain('"type":"link"');
  });

  describe('list keys', () => {
    it('Enter continues a list and Enter on an empty item leaves it', () => {
      const editor = makeEditor();
      type(editor, '- one');
      expect(press(editor, 'Enter')).toBe(true);
      type(editor, 'two');
      expect(getMarkdown(editor)).toBe('- one\n- two');
      press(editor, 'Enter');
      press(editor, 'Enter');
      expect(blocks(editor)).toEqual(['bulletList', 'paragraph']);
    });

    it('Tab indents and Shift+Tab outdents an item', () => {
      const editor = makeEditor();
      type(editor, '- one');
      press(editor, 'Enter');
      type(editor, 'two');
      press(editor, 'Tab');
      expect(getMarkdown(editor)).toBe('- one\n  - two');
      press(editor, 'Tab', { shiftKey: true });
      expect(getMarkdown(editor)).toBe('- one\n- two');
    });

    it('the indent commands move an item like Tab, and say when they can', () => {
      const editor = makeEditor('- [ ] one\n- [ ] two');
      expect(editorState(editor)).toEqual({ active: ['taskList'], highlight: null, canOutdent: true });
      editor.commands.setTextSelection(editor.state.doc.content.size - 3);
      expect(editorState(editor)).toMatchObject({ canIndent: true, canOutdent: true });
      runCommand(editor, 'indent');
      expect(getMarkdown(editor)).toBe('- [ ] one\n  - [ ] two');
      expect(editorState(editor).canIndent).toBeUndefined();
      runCommand(editor, 'outdent');
      expect(getMarkdown(editor)).toBe('- [ ] one\n- [ ] two');
      const plain = makeEditor('text');
      runCommand(plain, 'indent');
      expect(getMarkdown(plain)).toBe('text');
      expect(editorState(plain)).toEqual({ active: [], highlight: null });
    });

    it('Enter in a task list continues with an unchecked task', () => {
      const editor = makeEditor();
      type(editor, '[ ] a');
      press(editor, 'Enter');
      type(editor, 'b');
      expect(getMarkdown(editor)).toBe('- [ ] a\n- [ ] b');
    });
  });

  it('undoes a shortcut conversion', () => {
    const editor = makeEditor();
    type(editor, '# ');
    expect(blocks(editor)).toEqual(['heading']);
    editor.commands.undo();
    expect(editor.state.doc.textContent).toBe('# ');
    expect(blocks(editor)).toEqual(['paragraph']);
  });
});

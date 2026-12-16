import { TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { runCommand } from '../src/commands.js';
import { blocks, getMarkdown, makeEditor, press, type } from './helpers.js';

const MD = '앞\n\n| 시점 | 내용 |\n|---|:-:|\n| **11.17** | a \\| b |\n| 12월 | `x` <mark>표시</mark> |\n\n뒤';
const into = (e: ReturnType<typeof makeEditor>, text: string) => {
  e.state.doc.descendants((n, p) => {
    if (n.isText && n.text!.includes(text)) e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, p + n.text!.indexOf(text) + text.length)));
  });
};

describe('tables', () => {
  it('are shown and kept, however often the note is saved', () => {
    const e = makeEditor(MD);
    expect(blocks(e)).toEqual(['paragraph', 'table', 'paragraph']);
    expect(e.view.dom.querySelectorAll('td')).toHaveLength(4);
    expect(e.view.dom.querySelector('td strong')?.textContent).toBe('11.17');
    const once = getMarkdown(e);
    expect(once).toContain('a \\| b');
    expect(once).toContain(':-');
    expect(once.startsWith('앞\n\n|')).toBe(true);
    expect(getMarkdown(makeEditor(once))).toBe(once);
    expect(makeEditor(once).getJSON()).toEqual(e.getJSON());
  });

  it('stay when the text next to them, or a cell, is edited', () => {
    const e = makeEditor(MD);
    into(e, '앞');
    type(e, '!');
    into(e, '12월');
    type(e, ' 말');
    const md = getMarkdown(e);
    expect(md).toContain('앞!');
    expect(md).toMatch(/\| 12월 말 +\|/);
    expect(md).toContain('**11.17**');
  });

  it('a second line in a cell is kept; a list or toggle cannot get into one', () => {
    const e = makeEditor(MD);
    into(e, '12월');
    press(e, 'Enter');
    type(e, '- 둘째');
    runCommand(e, 'bulletList');
    runCommand(e, 'quote');
    const again = makeEditor(getMarkdown(e));
    expect(blocks(again)).toEqual(['paragraph', 'table', 'paragraph']);
    expect(again.getText()).toContain('둘째');
    expect(again.view.dom.querySelector('td li, td blockquote')).toBeNull();
    runCommand(e, 'toggle');
    expect(blocks(e)).toEqual(['paragraph', 'table', 'toggle', 'paragraph']);
  });

  it('are kept inside a toggle', () => {
    const md = getMarkdown(makeEditor('> [!toggle]- 접기\n> | a | b |\n> |---|---|\n> | 1 | 2 |'));
    const again = makeEditor(md);
    expect(again.view.dom.querySelectorAll('td')).toHaveLength(2);
    expect(getMarkdown(again)).toBe(md);
  });
});

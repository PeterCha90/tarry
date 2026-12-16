import { TextSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { runCommand, activeCommands } from '../src/commands.js';
import { setMarkdown } from '../src/markdown.js';
import { pictureSpot } from '../src/uploadPlaceholders.js';
import { blocks, getMarkdown, makeEditor, press, type } from './helpers.js';

const open: Editor[] = [];
const make = (md = '') => {
  const e = makeEditor(md);
  document.body.append(e.view.dom);
  open.push(e);
  return e;
};
afterEach(() => {
  for (const e of open.splice(0)) e.destroy();
});
/** Puts the caret right after (or before) the first occurrence of `text`. */
const caret = (e: Editor, text: string, where: 'before' | 'after' = 'after') => {
  let at = -1;
  e.state.doc.descendants((n, p) => {
    const i = n.isText ? n.text!.indexOf(text) : -1;
    if (at < 0 && i >= 0) at = p + i + (where === 'after' ? text.length : 0);
  });
  if (at < 0) throw new Error(`no ${text}`);
  e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, at)));
};
const arrow = (e: Editor) => e.view.dom.querySelector<HTMLButtonElement>('.np-toggle-button')!;

describe('toggle: typing', () => {
  it('"> " then a title, Enter, and text inside', () => {
    const e = make();
    type(e, '> Plan');
    press(e, 'Enter');
    type(e, 'first');
    press(e, 'Enter');
    type(e, '- item');
    expect(getMarkdown(e)).toBe('> [!toggle]+ Plan\n> first\n>\n> - item');
  });

  it('turns a line that already has text into the title', () => {
    const e = make('hello **bold**');
    caret(e, 'hello', 'before');
    type(e, '> ');
    expect(getMarkdown(e)).toBe('> [!toggle]+ hello **bold**');
    type(e, 'X');
    expect(getMarkdown(e)).toBe('> [!toggle]+ Xhello **bold**');
  });

  it('Enter on the empty line at the end leaves the toggle', () => {
    const e = make();
    type(e, '> T');
    press(e, 'Enter');
    type(e, 'in');
    press(e, 'Enter');
    press(e, 'Enter');
    type(e, 'out');
    expect(getMarkdown(e)).toBe('> [!toggle]+ T\n> in\n\nout');
  });

  it('Enter in an empty title gives a plain line back; Backspace too', () => {
    for (const key of ['Enter', 'Backspace']) {
      const e = make();
      type(e, '> ');
      press(e, key);
      type(e, 'x');
      expect(blocks(e)).not.toContain('toggle');
      expect(getMarkdown(e)).toBe('x');
    }
  });

  it('Enter in the middle of a title moves the rest inside when open, below when folded', () => {
    const a = make('> [!toggle]+ one two\n> in');
    caret(a, 'one');
    press(a, 'Enter');
    expect(getMarkdown(a)).toMatch(/^> \[!toggle\]\+ one\n> +two\n>\n> in$/);
    const b = make('> [!toggle]- one two\n> in');
    caret(b, 'one');
    press(b, 'Enter');
    type(b, '!');
    expect(getMarkdown(b)).toBe('> [!toggle]- one\n> in\n\n! two');
  });

  it('Enter in front of a title opens a line above', () => {
    const e = make('> [!toggle]- one\n> in');
    caret(e, 'one', 'before');
    press(e, 'Enter');
    expect(blocks(e)).toEqual(['paragraph', 'toggle']);
  });

  it('Backspace in front of a title unfolds it into plain blocks, hidden ones included', () => {
    const e = make('> [!toggle]- one\n> in\n>\n> - a');
    caret(e, 'one', 'before');
    press(e, 'Backspace');
    expect(getMarkdown(e)).toBe('one\n\nin\n\n- a');
    type(e, 'X');
    expect(getMarkdown(e)).toContain('Xone');
  });

  it('never joins the next line into a folded part', () => {
    const e = make('> [!toggle]- one\n> in\n\nnext');
    caret(e, 'next', 'before');
    press(e, 'Backspace');
    expect(getMarkdown(e)).toBe('> [!toggle]+ one\n> in\n\nnext');
    caret(e, 'one');
    arrow(e).click();
    expect(press(e, 'Delete')).toBe(true);
    expect(getMarkdown(e)).toBe('> [!toggle]- one\n> in\n\nnext');
  });

  it('goes into another toggle and into a quote, not into a list line or a title', () => {
    const e = make();
    type(e, '> A');
    press(e, 'Enter');
    type(e, '> B');
    press(e, 'Enter');
    type(e, 'deep');
    expect(getMarkdown(e)).toBe('> [!toggle]+ A\n> > [!toggle]+ B\n> > deep');
    const li = make();
    type(li, '- > x');
    expect(getMarkdown(li)).not.toContain('[!toggle]');
    const title = make();
    type(title, '> > x');
    expect(getMarkdown(title)).toContain('[!toggle]+');
    expect(blocks(title)).toEqual(['toggle']);
  });

  it('"| " makes a quote, still saved as a Markdown quote', () => {
    const e = make();
    type(e, '| said');
    expect(blocks(e)).toEqual(['blockquote']);
    expect(getMarkdown(e)).toBe('> said');
  });

  it('a line with a line break or a picture keeps all of it', () => {
    const e = make('one  \ntwo ![p](tarry-file:11111111-1111-1111-1111-111111111111)');
    caret(e, 'one', 'before');
    type(e, '> ');
    const md = getMarkdown(e);
    expect(md).toBe('> [!toggle]+ one\n> two ![p](tarry-file:11111111-1111-1111-1111-111111111111)');
  });
});

describe('toggle: folding', () => {
  it('the arrow folds and unfolds, and the state is saved', () => {
    const e = make('> [!toggle]+ one\n> in');
    const dom = e.view.dom.querySelector<HTMLElement>('.np-toggle')!;
    expect(dom.dataset.open).toBe('true');
    arrow(e).click();
    expect(dom.dataset.open).toBe('false');
    expect(arrow(e).getAttribute('aria-expanded')).toBe('false');
    expect(getMarkdown(e)).toBe('> [!toggle]- one\n> in');
  });
  it('takes a caret out of the part being folded', () => {
    const e = make('> [!toggle]+ one\n> in');
    caret(e, 'in');
    arrow(e).click();
    type(e, '!');
    expect(getMarkdown(e)).toBe('> [!toggle]- one!\n> in');
  });
  it('left and right step over the folded part', () => {
    const e = make('> [!toggle]- one\n> in\n\nnext');
    caret(e, 'one');
    press(e, 'ArrowRight');
    type(e, 'R');
    caret(e, 'Rnext', 'before');
    press(e, 'ArrowLeft');
    type(e, 'L');
    expect(getMarkdown(e)).toBe('> [!toggle]- oneL\n> in\n\nRnext');
  });
  it('an empty toggle opens with a line to write on, which is not saved', () => {
    const e = make('> [!toggle]- one');
    arrow(e).click();
    expect(e.state.doc.firstChild!.childCount).toBe(2);
    expect(getMarkdown(e)).toBe('> [!toggle]+ one');
  });
});

describe('toggle: Markdown', () => {
  const DOC = `# T

> [!toggle]- Folded **bold** and \`code\`
> text
>
> - [ ] a
> - [x] b
>
> > [!toggle]+ Inner
> > deep
>
> \`\`\`ts
> const a = 1;
>
> b > c;
> \`\`\`

> [!toggle]+ Empty

> a quote

- item

end`;
  it('gives back the same text over repeated load and save', () => {
    const e = make(DOC);
    expect(getMarkdown(e)).toBe(DOC);
    setMarkdown(e, getMarkdown(e));
    expect(getMarkdown(e)).toBe(DOC);
    expect(blocks(e)).toEqual(['heading', 'toggle', 'toggle', 'blockquote', 'bulletList', 'paragraph']);
  });
  it('reads what others write: no mark, no space, other case, right after a line of text', () => {
    expect(getMarkdown(make('>[!TOGGLE] A\n>b'))).toBe('> [!toggle]+ A\n> b');
    expect(getMarkdown(make('text\n> [!toggle]- A\n> b\nafter'))).toBe('text\n\n> [!toggle]- A\n> b\n\nafter');
    expect(blocks(make('> [!note]- A\n> b'))).toEqual(['blockquote']);
  });
  it('reads a toggle whose marker was escaped by an app version that only knew quotes', () => {
    expect(getMarkdown(make('> \\[!toggle\\]- A\n> b'))).toBe('> [!toggle]- A\n> b');
  });
  it('a note opened in one editor does not change how other Markdown on the page is read', async () => {
    make('> [!toggle]- A\n> b');
    const { marked } = await import('marked');
    expect(marked.lexer('> [!toggle]- A\n> b')[0]!.type).toBe('blockquote');
  });
});

describe('toolbar commands', () => {
  it('heading goes through three sizes and back', () => {
    const e = make('x');
    const seen = [1, 2, 3, 4].map(() => (runCommand(e, 'heading'), getMarkdown(e)));
    expect(seen).toEqual(['# x', '## x', '### x', 'x']);
  });
  it('toggle turns on and off, and the active ones are reported', () => {
    const e = make('x');
    runCommand(e, 'toggle');
    expect(activeCommands(e)).toEqual(['toggle']);
    expect(getMarkdown(e)).toBe('> [!toggle]+ x');
    runCommand(e, 'toggle');
    expect(getMarkdown(e)).toBe('x');
  });
  it('a heading becomes a toggle; from a list line a new one opens below the list', () => {
    const h = make('## Plan');
    caret(h, 'Plan');
    runCommand(h, 'toggle');
    expect(getMarkdown(h)).toBe('> [!toggle]+ Plan');
    const l = make('- one\n- two\n\nafter');
    caret(l, 'one');
    runCommand(l, 'toggle');
    type(l, 'New');
    expect(getMarkdown(l)).toBe('- one\n- two\n\n> [!toggle]+ New\n\nafter');
  });

  it('a picture asked for from a folded title goes below the toggle', () => {
    const e = make('> [!toggle]- one\n> in\n\nnext');
    caret(e, 'one');
    expect(pictureSpot(e.state)).toBe(e.state.doc.firstChild!.nodeSize);
  });
});

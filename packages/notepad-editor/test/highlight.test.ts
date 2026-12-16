import { describe, expect, it } from 'vitest';
import { editorState, runCommand } from '../src/commands.js';
import { getMarkdown, makeEditor, type } from './helpers.js';

const select = (e: ReturnType<typeof makeEditor>, from: number, to = from) => e.commands.setTextSelection({ from, to });

describe('highlighter', () => {
  it('comes back the same after save and load, with other marks inside, around and across it', () => {
    for (const md of [
      'a <mark>b</mark> c',
      'a <mark class="green">b</mark> c',
      '<mark class="blue">**b** c</mark>',
      '**<mark>b</mark> c**',
      '# <mark class="pink">title</mark>',
      '- [ ] <mark>task</mark>',
      '<mark>a [l](http://x.y) `</mark>` b</mark>',
      '<u>a <mark>b</mark></u>',
    ]) {
      const once = getMarkdown(makeEditor(md));
      expect(getMarkdown(makeEditor(once))).toBe(once);
      expect(makeEditor(md).getText()).not.toMatch(/\*|mark class/);
    }
    expect(getMarkdown(makeEditor('a <mark class="green">b</mark> c'))).toBe('a <mark class="green">b</mark> c');
    expect(getMarkdown(makeEditor('<mark class="blue">**b** c</mark>'))).toBe('<mark class="blue">**b** c</mark>');
  });

  it('colours the selection, changes the colour, and the same colour again takes it off', () => {
    const e = makeEditor('hello world');
    select(e, 1, 6);
    runCommand(e, 'highlight', 'green');
    expect(getMarkdown(e)).toBe('<mark class="green">hello</mark> world');
    expect(editorState(e)).toEqual({ active: ['highlight'], highlight: 'green' });
    runCommand(e, 'highlight', 'yellow');
    expect(getMarkdown(e)).toBe('<mark>hello</mark> world');
    runCommand(e, 'highlight', 'yellow');
    expect(getMarkdown(e)).toBe('hello world');
    expect(editorState(e).highlight).toBeNull();
  });

  it('with only a caret: the whole stretch it is in, or what is typed next', () => {
    const e = makeEditor('<mark>hello</mark> world');
    select(e, 3);
    runCommand(e, 'highlight', 'pink');
    expect(getMarkdown(e)).toBe('<mark class="pink">hello</mark> world');
    expect(e.state.selection.from).toBe(3);
    runCommand(e, 'highlight', null);
    expect(getMarkdown(e)).toBe('hello world');
    select(e, 12);
    runCommand(e, 'highlight', 'blue');
    type(e, '!!');
    runCommand(e, 'highlight', 'blue');
    type(e, '?');
    expect(getMarkdown(e)).toBe('hello world<mark class="blue">!!</mark>?');
  });

  it('==text== highlights, a comparison does not, and an unknown colour shows as yellow', () => {
    const e = makeEditor();
    type(e, 'a ==b c== d');
    expect(getMarkdown(e)).toBe('a <mark>b c</mark> d');
    const f = makeEditor();
    type(f, 'a == b == c');
    expect(getMarkdown(f)).toBe('a == b == c');
    expect(getMarkdown(makeEditor('<mark class="teal">x</mark>'))).toBe('<mark>x</mark>');
  });
});

import { describe, expect, it } from 'vitest';
import { getMarkdown, makeEditor, press, type } from './helpers.js';
import { activeCommands, runCommand } from '../src/commands.js';

const selectAll = (editor: ReturnType<typeof makeEditor>) => editor.commands.selectAll();

// TipTap's "Mod" is Cmd on a Mac and Ctrl elsewhere; jsdom does not report a Mac.
const MOD = { ctrlKey: true };

describe('underline (Cmd+U)', () => {
  it('Mod+U underlines the selection and saves it as <u>', () => {
    const editor = makeEditor('hello');
    selectAll(editor);
    expect(press(editor, 'u', MOD)).toBe(true);
    expect(editor.isActive('underline')).toBe(true);
    expect(getMarkdown(editor)).toBe('<u>hello</u>');
  });

  it('the toolbar command underlines too, and reports it as on', () => {
    const editor = makeEditor('hello');
    selectAll(editor);
    runCommand(editor, 'underline');
    expect(getMarkdown(editor)).toBe('<u>hello</u>');
    expect(activeCommands(editor)).toContain('underline');
    runCommand(editor, 'underline');
    expect(getMarkdown(editor)).toBe('hello');
  });

  it('reads <u> back as underline, so it survives save and reload', () => {
    const editor = makeEditor('a <u>b</u> c');
    expect(getMarkdown(editor)).toBe('a <u>b</u> c');
    let underlined = '';
    editor.state.doc.descendants((n) => {
      if (n.isText && n.marks.some((m) => m.type.name === 'underline')) underlined += n.text;
    });
    expect(underlined).toBe('b');
  });

  it('pressing Cmd+U again removes it', () => {
    const editor = makeEditor('<u>hello</u>');
    selectAll(editor);
    press(editor, 'u', MOD);
    expect(getMarkdown(editor)).toBe('hello');
  });
});

describe('bold on inline code', () => {
  it('Cmd+B on code makes it bold code', () => {
    const editor = makeEditor('`npm i`');
    selectAll(editor);
    expect(press(editor, 'b', MOD)).toBe(true);
    expect(editor.isActive('bold')).toBe(true);
    expect(editor.isActive('code')).toBe(true);
    expect(getMarkdown(editor)).toBe('**`npm i`**');
  });

  it('reads **`x`** back as bold code', () => {
    const editor = makeEditor('a **`x`** b');
    expect(getMarkdown(editor)).toBe('a **`x`** b');
    let both = '';
    editor.state.doc.descendants((n) => {
      const names = n.marks.map((m) => m.type.name);
      if (n.isText && names.includes('bold') && names.includes('code')) both += n.text;
    });
    expect(both).toBe('x');
  });

  it('typing `code` inside bold text keeps the bold', () => {
    const editor = makeEditor();
    press(editor, 'b', MOD);
    type(editor, '`x`');
    expect(getMarkdown(editor)).toBe('**`x`**');
  });

  it('italic and underline also work on code', () => {
    const editor = makeEditor('`x`');
    selectAll(editor);
    press(editor, 'i', MOD);
    press(editor, 'u', MOD);
    const md = getMarkdown(editor);
    expect(md).toContain('`x`');
    expect(md).toContain('*');
    expect(md).toContain('<u>');
    // and it reads back the same
    expect(getMarkdown(makeEditor(md))).toBe(md);
  });

  it('code inside a link stays inside it', () => {
    const editor = makeEditor('[`x`](https://example.com/a)');
    expect(getMarkdown(editor)).toBe('[`x`](https://example.com/a)');
  });

  it('code text is not treated as Markdown inside the span', () => {
    const editor = makeEditor('`**not bold**`');
    expect(editor.isActive('bold')).toBe(false);
    expect(getMarkdown(editor)).toBe('`**not bold**`');
  });
});

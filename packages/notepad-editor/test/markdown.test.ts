import { describe, expect, it } from 'vitest';
import { getMarkdown, makeEditor } from './helpers.js';
import { setMarkdown } from '../src/markdown.js';

const DOC = `# Title

## Section

Some **bold**, *italic*, ~~strike~~ and \`code\` with a [named link](https://example.com/a?b=1) and https://example.org/path bare, arrows → ← ⇒ and an ellipsis …

- one
  - nested
    - deeper
- two

1. first
2. second

- [ ] todo
- [x] done
  - [ ] sub task

> a quote

\`\`\`ts
const a = 1;
\`\`\`

---

한글 **굵게**와 \`코드\`

- 항목
- 항목 둘

last line`;

/** Load, save, repeat: returns every serialization. */
function cycles(markdown: string, times: number): string[] {
  const editor = makeEditor(markdown);
  const out = [getMarkdown(editor)];
  for (let i = 0; i < times; i++) {
    setMarkdown(editor, out[out.length - 1]!);
    out.push(getMarkdown(editor));
  }
  editor.destroy();
  return out;
}

describe('Markdown round trip', () => {
  it('gives back the same Markdown for a representative document', () => {
    const [first] = cycles(DOC, 0);
    // Mixed bullet/task siblings are the only place the writer re-spaces lists, and DOC avoids them.
    expect(first).toBe(DOC);
  });

  it('is idempotent over three load/save cycles', () => {
    const out = cycles(DOC, 3);
    expect(new Set(out).size).toBe(1);
  });

  it('keeps the document structure, not just the text, across cycles', () => {
    const a = makeEditor(DOC);
    const b = makeEditor(getMarkdown(a));
    expect(b.getJSON()).toEqual(a.getJSON());
  });

  it('does not accumulate backslashes or blank lines on text full of special characters', () => {
    const tricky = 'snake_case and 2*3 and a * b and <tag> and a \\ backslash and [x] 1. not a list';
    const out = cycles(tricky, 4);
    expect(new Set(out).size).toBe(1);
    expect(out[0]).not.toMatch(/\\\\\\/);
  });

  it('does not grow a trailing blank line after a list or code block', () => {
    for (const doc of ['- a\n- b', '```\ncode\n```', 'a\n\n---', '- [ ] a']) {
      const out = cycles(doc, 3);
      expect(out.every((m) => m === doc)).toBe(true);
    }
  });

  it('drops trailing blank lines of loaded input', () => {
    expect(cycles('hello\n\n\n', 2)).toEqual(['hello', 'hello', 'hello']);
  });

  it('keeps text that looks like a block marker as text', () => {
    const doc = '\\# not a heading\n\n\\- not a list\n\n1\\. not numbered\n\n\\> not a quote';
    const editor = makeEditor(doc);
    expect((editor.getJSON().content ?? []).map((n: { type?: string }) => n.type)).toEqual(['paragraph', 'paragraph', 'paragraph', 'paragraph']);
    // "\>" comes back as the equivalent "&gt;" entity (TipTap's choice); what matters is that it is stable.
    const out = cycles(doc, 3);
    expect(new Set(out).size).toBe(1);
    expect(out[0]).toBe(doc.replace('\\>', '&gt;'));
  });

  it('saves a typed URL bare and an edited link text with brackets', () => {
    expect(cycles('see https://example.com now', 2)[2]).toBe('see https://example.com now');
    expect(cycles('see [here](https://example.com) now', 2)[2]).toBe('see [here](https://example.com) now');
  });

  it('preserves task checked state', () => {
    const editor = makeEditor('- [x] a\n- [ ] b');
    const items = (editor.getJSON().content?.[0]?.content as Array<{ attrs?: { checked?: boolean } }>).map((i) => i.attrs?.checked);
    expect(items).toEqual([true, false]);
  });

  it('handles an empty document', () => {
    expect(cycles('', 2)).toEqual(['', '', '']);
  });
});

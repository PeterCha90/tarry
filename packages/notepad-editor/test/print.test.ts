import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { renderPrintHtml } from '../src/print.js';

const css = readFileSync('src/styles.css', 'utf8');
const PIXEL = 'data:image/png;base64,iVBORw0KGgo=';
const print = (markdown: string, more = {}) => new DOMParser().parseFromString(renderPrintHtml({ markdown, css, title: 'x', ...more }), 'text/html');

describe('a note as a printable page', () => {
  it('holds what the editor shows', () => {
    const doc = print('# Title\n\nA <mark class="pink">bright</mark> word\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n- [x] done\n- [ ] open');
    expect(doc.querySelector('h1')!.textContent).toBe('Title');
    expect(doc.querySelector('mark.pink')!.textContent).toBe('bright');
    expect([...doc.querySelectorAll('td')].map((td) => td.textContent)).toEqual(['1', '2']);
    expect([...doc.querySelectorAll('input')].map((i) => i.hasAttribute('checked'))).toEqual([true, false]);
  });

  it('keeps a toggle folded or open, as it is in the note', () => {
    const doc = print('> [!toggle]- Folded\n> a\n\ntext\n\n> [!toggle]+ Open\n> b');
    expect([...doc.querySelectorAll('.np-toggle')].map((t) => t.getAttribute('data-open'))).toEqual(['false', 'true']);
  });

  it('shows pictures at their size and leaves the editing parts out', () => {
    const doc = print(`![cat|320](${PIXEL})`);
    const img = doc.querySelector<HTMLImageElement>('img.np-image')!;
    expect(img.getAttribute('src')).toBe(PIXEL);
    expect(img.style.width).toBe('320px');
    expect(doc.querySelector('.np-image-handle, [contenteditable], script')).toBeNull();
  });

  it('keeps table columns as wide as on screen, within the paper, and leaves nothing behind in the page', () => {
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 657 } as DOMRect);
    const doc = print('| a | b |\n| --- | --- |\n| 1 | 2 |');
    rect.mockRestore();
    expect(doc.querySelector('table')!.hasAttribute('data-rows')).toBe(true);
    expect([...doc.querySelectorAll('td')].map((td) => td.style.width)).toEqual(['327.5px', '327.5px']);
    expect(document.querySelector('.np-root')).toBeNull();
  });

  it('cannot be broken out of by the note or its title', () => {
    const html = renderPrintHtml({ markdown: '<script>alert(1)</script>\n\n<img src="https://x.test/a.png" onerror="alert(1)">', css: `${css}</style><script>1</script>`, title: '</title><script>1</script>' });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('script, [onerror], img[src^="http"]')).toBeNull();
    expect(html).toContain("default-src 'none'");
  });

  it('takes the colours, font and size it is given', () => {
    const html = renderPrintHtml({ markdown: 'a', css, title: 'x', theme: { text: '#123456', fontSize: 16 }, fontCss: '@font-face { font-family: F }', zoom: 0.75 });
    expect(html).toContain('--np-text: #123456;');
    expect(html).toContain('--np-font-size: 16px;');
    expect(html).toContain('@font-face { font-family: F }');
    expect(html).toContain('zoom: 0.75');
    expect(html).not.toContain('@page');
    expect(renderPrintHtml({ markdown: 'a', css, title: 'x' })).toContain('@page');
  });
});

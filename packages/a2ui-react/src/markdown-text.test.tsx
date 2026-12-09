import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MarkdownText } from './index.js';

// Chat bubbles render MarkdownText outside any <A2uiSurface>.
describe('MarkdownText outside a surface', () => {
  it('renders Markdown and hands links to onOpenUrl', () => {
    const open = vi.fn();
    const { container } = render(
      <MarkdownText content={'**굵게** 와 `code`\n\n> 인용\n\n[문서](https://example.com) ![x](https://example.com/a.png)'} onOpenUrl={open} theme="light" />,
    );
    expect(container.querySelector('strong')?.textContent).toBe('굵게');
    expect(container.querySelector('code')?.textContent).toBe('code');
    expect(container.querySelector('blockquote')).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();
    fireEvent.click(screen.getByText('문서'));
    expect(open).toHaveBeenCalledWith('https://example.com');
    expect((container.firstChild as HTMLElement).style.getPropertyValue('--a2-primary')).not.toBe('');
  });

  // CommonMark refuses `**` as a closer when punctuation sits before it and a letter right after, which is how
  // Korean attaches a particle to an emphasised number, quote or bracket ("**80%**로"). The mobile renderer bolds these.
  describe('bold next to Korean particles', () => {
    const html = (content: string) => render(<MarkdownText content={content} onOpenUrl={() => undefined} />).container.querySelector('.a2-markdown')!;

    it.each([
      ['밝기를 100%에서 **80%**로 살짝 낮췄어요!', '80%', '밝기를 100%에서 80%로 살짝 낮췄어요!'],
      ['**"안녕"**이라고 했어요', '"안녕"', '"안녕"이라고 했어요'],
      ['이건 **괄호(예시)**입니다', '괄호(예시)', '이건 괄호(예시)입니다'],
      ['가격은**(약 3만 원)**입니다', '(약 3만 원)', '가격은(약 3만 원)입니다'],
    ])('%s', (content, bold, text) => {
      const el = html(content);
      expect(el.querySelector('strong')?.textContent).toBe(bold);
      expect(el.textContent).toBe(text);
    });

    it('keeps inline code and links inside the bold part', () => {
      const el = html('먼저 **`npm i`(설치)**를 하고 **[문서](https://example.com)!**도 보세요');
      const strongs = [...el.querySelectorAll('strong')];
      expect(strongs.map((s) => s.textContent)).toEqual(['npm i(설치)', '문서!']);
      expect(strongs[0]!.querySelector('code')?.textContent).toBe('npm i');
      expect(el.textContent).toBe('먼저 npm i(설치)를 하고 문서!도 보세요');
    });

    it('bolds several in one line and leaves ordinary bold alone', () => {
      const el = html('**80%**로, 다시 **50%**로, 그리고 **평범한** 굵게');
      expect([...el.querySelectorAll('strong')].map((s) => s.textContent)).toEqual(['80%', '50%', '평범한']);
    });

    it.each([
      ['2 ** 3 ** 4 는 거듭제곱'],            // spaces inside: not emphasis
      ['별표 두 개 ** 는 그대로'],              // a lone marker
      ['`**80%**로` 는 코드'],                  // code spans are never touched
      ['```\n**80%**로\n```'],                 // nor code blocks
      ['\\*\\*80%\\*\\*로 는 일부러 막은 것'],   // escaped by the author
    ])('leaves %s as written', (content) => {
      const el = html(content.replace(/\\n/g, '\n'));
      expect(el.querySelector('strong')).toBeNull();
      expect(el.textContent).toContain('**');
    });
  });

  it('does not link non-http urls', () => {
    const { container } = render(<MarkdownText content="[x](javascript:alert(1))" onOpenUrl={() => undefined} />);
    expect(container.querySelector('a')).toBeNull();
  });
});

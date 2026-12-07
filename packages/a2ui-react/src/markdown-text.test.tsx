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

  it('does not link non-http urls', () => {
    const { container } = render(<MarkdownText content="[x](javascript:alert(1))" onOpenUrl={() => undefined} />);
    expect(container.querySelector('a')).toBeNull();
  });
});

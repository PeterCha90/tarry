import { act, fireEvent, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { diffLines } from './components/tarry.js';
import { formatCell, pageWindow } from './components/lists.js';
import { formatClock } from './components/feedback.js';
import { renderComponent, text } from './test/helpers.js';

describe('Markdown safety', () => {
  const md = (content: string) => renderComponent({ component: 'Markdown', content });

  it('renders formatting, lists and GFM tables', () => {
    const { container } = md('# 제목\n\n**굵게** 그리고 `코드`\n\n- 하나\n- 둘\n\n| a | b |\n|---|---|\n| 1 | 2 |');
    expect(container.querySelector('h1')).toHaveTextContent('제목');
    expect(container.querySelector('strong')).toHaveTextContent('굵게');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelector('table')).not.toBeNull();
  });

  it('does not render raw HTML (script, img, event handlers, iframes)', () => {
    const { container } = md(
      'hi <script>window.__x=1</script><img src="https://evil.test/a.png" onerror="window.__x=2"><iframe src="https://evil.test"></iframe><b onclick="window.__x=3">bold</b>',
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('[onclick]')).toBeNull();
    expect((window as unknown as { __x?: number }).__x).toBeUndefined();
  });

  it('does not load markdown images', () => {
    const { container } = md('![x](https://evil.test/track.png)');
    expect(container.querySelector('img')).toBeNull();
  });

  it('drops javascript: and data: links but keeps the text', () => {
    const { container } = md('[a](javascript:alert(1)) [b](data:text/html,x) [c](https://ok.test)');
    const links = [...container.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://ok.test']);
    expect(container.textContent).toContain('a');
    expect(container.textContent).toContain('b');
  });

  it('opens real links safely', () => {
    const { container } = md('[c](https://ok.test)');
    const a = container.querySelector('a')!;
    expect(a).toHaveAttribute('target', '_blank');
    expect(a.getAttribute('rel')).toContain('noopener');
    expect(a.getAttribute('rel')).toContain('noreferrer');
  });
});

describe('content components', () => {
  it('Heading renders the requested level', () => {
    renderComponent({ component: 'Heading', text: '제목', level: 3 });
    expect(screen.getByRole('heading', { level: 3, name: '제목' })).toBeInTheDocument();
  });

  it('Image requires alt text to be exposed and falls back when it fails to load', () => {
    const { container } = renderComponent({ component: 'Image', src: 'https://example.com/a.png', alt: '고양이', aspect: '1:1' });
    const img = screen.getByRole('img', { name: '고양이' });
    expect(img).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(container.querySelector('.a2-image')).toHaveStyle({ aspectRatio: '1 / 1' });
    fireEvent.error(img);
    expect(screen.getByRole('img', { name: '고양이' })).toHaveTextContent('이미지를 불러오지 못했어요');
  });

  it('Link opens with a safe rel', () => {
    renderComponent({ component: 'Link', text: '사이트', url: 'https://example.com' }, [], undefined, { onAction: undefined });
    const a = screen.getByRole('link', { name: '사이트' });
    expect(a).toHaveAttribute('href', 'https://example.com');
    expect(a.getAttribute('rel')).toMatch(/noopener/);
  });

  it('CodeBlock shows filename, code and copies on request', async () => {
    const writeText = mockClipboard();
    renderComponent({ component: 'CodeBlock', code: 'const a = 1;', filename: 'a.ts' });
    expect(screen.getByText('a.ts')).toBeInTheDocument();
    expect(screen.getByText('const a = 1;')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '코드 복사' }));
    expect(writeText).toHaveBeenCalledWith('const a = 1;');
    expect(await screen.findByText('복사됨')).toBeInTheDocument();
  });

  it('KeyValue resolves bound values', () => {
    renderComponent({ component: 'KeyValue', items: [{ label: '상태', value: { path: '/status' } }] }, [], { status: '진행 중' });
    expect(screen.getByText('상태')).toBeInTheDocument();
    expect(screen.getByText('진행 중')).toBeInTheDocument();
  });

  it('Chip can be removed', async () => {
    renderComponent({ component: 'Chip', text: '태그', removable: true });
    await userEvent.click(screen.getByRole('button', { name: '태그 제거' }));
    expect(screen.queryByText('태그')).toBeNull();
  });

  it('Timestamp renders a machine-readable time', () => {
    renderComponent({ component: 'Timestamp', value: '2026-12-05T09:00:00+09:00', format: 'date' });
    expect(document.querySelector('time')).toHaveAttribute('datetime', '2026-12-05T00:00:00.000Z');
  });

  it('Kbd shows each key', () => {
    renderComponent({ component: 'Kbd', keys: ['Ctrl', 'K'] });
    expect(screen.getByText('Ctrl').tagName).toBe('KBD');
    expect(screen.getByText('K').tagName).toBe('KBD');
  });

  it('Avatar, Badge, Quote, Citation, EmptyState render their text', () => {
    renderComponent(
      { component: 'Column', children: ['b', 'q', 'c', 'e'] },
      [
        { id: 'b', component: 'Badge', text: '새 소식', tone: 'info' },
        { id: 'q', component: 'Quote', text: '인용문', source: '출처' },
        { id: 'c', component: 'Citation', title: '출처 글', url: 'https://example.com/p', snippet: '발췌' },
        { id: 'e', component: 'EmptyState', title: '아무것도 없어요' },
      ],
    );
    for (const t of ['새 소식', '인용문', '출처 글', '발췌', '아무것도 없어요']) expect(screen.getByText(t)).toBeInTheDocument();
  });
});

describe('status components', () => {
  it('Banner shows title, body and its action', () => {
    renderComponent(
      { component: 'Banner', tone: 'warning', title: '주의', body: '조심하세요', action: 'b' },
      [{ id: 'b', component: 'Button', label: '확인', action: { event: { name: 'agent.send' } } }],
    );
    expect(screen.getByText('주의')).toBeInTheDocument();
    expect(screen.getByText('조심하세요')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '확인' })).toBeInTheDocument();
  });

  it('ProgressBar exposes progress semantics and follows a binding', () => {
    const { store } = renderComponent({ component: 'ProgressBar', value: { path: '/p' }, label: '업로드' }, [], { p: 25 });
    expect(screen.getByRole('progressbar', { name: '업로드' })).toHaveAttribute('aria-valuenow', '25');
    act(() => {
      store.setData('s1', '/p', 80);
    });
    expect(screen.getByRole('progressbar', { name: '업로드' })).toHaveAttribute('aria-valuenow', '80');
  });

  it('Stepper marks the current step', () => {
    renderComponent({ component: 'Stepper', steps: [{ label: '하나', state: 'done' }, { label: '둘', state: 'current' }] });
    const items = screen.getAllByRole('listitem');
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[0]).not.toHaveAttribute('aria-current');
  });

  it('StatusDot names its status', () => {
    renderComponent({ component: 'StatusDot', status: 'error', label: '오류' });
    expect(screen.getAllByText('오류').length).toBeGreaterThan(0);
  });

  it('Timer counts down to `until` and ends', () => {
    renderComponent({ component: 'Timer', until: '2000-01-01T00:00:00Z' });
    expect(screen.getByRole('timer')).toHaveTextContent('종료');
  });

  it('Timer counts up from `since`', () => {
    renderComponent({ component: 'Timer', since: new Date(Date.now() - 65_000).toISOString() });
    expect(screen.getByRole('timer')).toHaveTextContent(/01:0\d/);
  });

  it('formatClock formats minutes and hours', () => {
    expect(formatClock(65)).toBe('01:05');
    expect(formatClock(3725)).toBe('1:02:05');
    expect(formatClock(-5)).toBe('00:00');
  });
});

describe('layout components', () => {
  const kids: ReturnType<typeof text>[] = [text('a', '가'), text('b', '나')];

  it('Column, Row, Grid, Card render their children', () => {
    renderComponent(
      { component: 'Column', children: ['row', 'grid', 'card'] },
      [
        { id: 'row', component: 'Row', children: ['a'] },
        { id: 'grid', component: 'Grid', children: ['b'], columns: 3 },
        { id: 'card', component: 'Card', child: 'a', title: '카드 제목', subtitle: '부제목' },
        ...kids,
      ],
    );
    expect(screen.getAllByText('가')).toHaveLength(2);
    expect(screen.getByText('나')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '카드 제목' })).toBeInTheDocument();
    expect(screen.getByText('부제목')).toBeInTheDocument();
    expect(document.querySelector('.a2-grid')).toHaveAttribute('data-cols', '3');
  });

  it('Tabs shows one panel, switches on click and supports arrow keys', async () => {
    renderComponent(
      { component: 'Tabs', tabs: [{ label: '첫째', child: 'a' }, { label: '둘째', child: 'b' }] },
      kids,
    );
    expect(screen.getByRole('tab', { name: '첫째' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('가');
    await userEvent.click(screen.getByRole('tab', { name: '둘째' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('나');
    screen.getByRole('tab', { name: '둘째' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: '첫째' })).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('가');
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('tab', { name: '둘째' })).toHaveAttribute('aria-selected', 'true');
  });

  it('Tabs links tab and panel for assistive tech', () => {
    renderComponent({ component: 'Tabs', tabs: [{ label: '첫째', child: 'a' }] }, kids);
    const tab = screen.getByRole('tab');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tab.id);
    expect(tab).toHaveAttribute('aria-controls', screen.getByRole('tabpanel').id);
  });

  it('Section can collapse', async () => {
    renderComponent({ component: 'Section', title: '섹션', children: ['a'], collapsible: true }, kids);
    expect(screen.getByText('가')).toBeInTheDocument();
    const trigger = screen.getByRole('button', { name: /섹션/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('Section without collapsible shows a heading', () => {
    renderComponent({ component: 'Section', title: '섹션', children: ['a'] }, kids);
    expect(screen.getByRole('heading', { name: '섹션' })).toBeInTheDocument();
  });

  it('Carousel exposes its slides and controls', () => {
    renderComponent({ component: 'Carousel', children: ['a', 'b'] }, kids);
    expect(screen.getByRole('group', { name: '1 / 2' })).toHaveTextContent('가');
    expect(screen.getByRole('button', { name: '다음' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '이전' })).toBeInTheDocument();
  });

  it('ScrollArea is keyboard focusable', () => {
    renderComponent({ component: 'ScrollArea', child: 'a', maxHeight: 'sm' }, kids);
    expect(screen.getByRole('region', { name: '스크롤 영역' })).toHaveAttribute('tabindex', '0');
  });
});

describe('lists and tables', () => {
  it('Table renders headers, formatted cells and a row limit note', () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ name: `행${i}`, n: 1000 * (i + 1), p: 12.5, c: 5000, d: '2026-12-05T00:00:00Z', s: '완료', bar: i }));
    renderComponent({
      component: 'Table',
      maxRows: 3,
      rows,
      columns: [
        { key: 'name', label: '이름' },
        { key: 'n', label: '수', format: 'number' },
        { key: 'p', label: '비율', format: 'percent' },
        { key: 'c', label: '금액', format: 'currency' },
        { key: 's', label: '상태', format: 'badge' },
        { key: 'bar', label: '막대', format: 'bar' },
      ],
    });
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['이름', '수', '비율', '금액', '상태', '막대']);
    expect(within(table).getAllByRole('row')).toHaveLength(4); // header + 3
    expect(within(table).getByText('2,000')).toBeInTheDocument();
    expect(within(table).getAllByText('12.5%')).toHaveLength(3);
    expect(within(table).getAllByText('5,000원')).toHaveLength(3);
    expect(screen.getByText('외 2행')).toBeInTheDocument();
  });

  it('Table follows a bound rows array', () => {
    const { store } = renderComponent(
      { component: 'Table', columns: [{ key: 'a', label: 'A' }], rows: { path: '/rows' } },
      [],
      { rows: [{ a: '하나' }] },
    );
    expect(screen.getByText('하나')).toBeInTheDocument();
    act(() => {
      store.setData('s1', '/rows', [{ a: '둘' }]);
    });
    expect(screen.getByText('둘')).toBeInTheDocument();
  });

  it('Table with no rows says so', () => {
    renderComponent({ component: 'Table', columns: [{ key: 'a', label: 'A' }], rows: [] });
    expect(screen.getByText('표시할 데이터가 없어요')).toBeInTheDocument();
  });

  it('formatCell handles odd values', () => {
    expect(formatCell('abc', 'number')).toBe('abc');
    expect(formatCell(null, 'number')).toBe('');
    expect(formatCell('42', 'number')).toBe('42');
    expect(formatCell({ a: 1 }, 'text')).toBe('{"a":1}');
    expect(formatCell('not a date', 'date')).toBe('not a date');
  });

  it('TreeList nests expandable nodes', () => {
    renderComponent({ component: 'TreeList', nodes: [{ label: '폴더', children: [{ label: '파일' }] }, { label: '루트 파일' }] });
    expect(screen.getByText('폴더')).toBeInTheDocument();
    expect(screen.getByText('루트 파일')).toBeInTheDocument();
    expect(document.querySelector('details')).not.toBeNull();
  });

  it('Pagination changes pages and disables the ends', async () => {
    renderComponent({ component: 'Pagination', page: 1, total: 3 });
    expect(screen.getByRole('button', { name: '이전 페이지' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '1페이지' })).toHaveAttribute('aria-current', 'page');
    await userEvent.click(screen.getByRole('button', { name: '다음 페이지' }));
    expect(screen.getByRole('button', { name: '2페이지' })).toHaveAttribute('aria-current', 'page');
    await userEvent.click(screen.getByRole('button', { name: '3페이지' }));
    expect(screen.getByRole('button', { name: '다음 페이지' })).toBeDisabled();
  });

  it('Pagination writes a bound page to the data model', async () => {
    const { store } = renderComponent({ component: 'Pagination', page: { path: '/page' }, total: 4 }, [], { page: 2 });
    await userEvent.click(screen.getByRole('button', { name: '다음 페이지' }));
    expect(store.getSurface('s1')!.dataModel).toEqual({ page: 3 });
    expect(screen.getByRole('button', { name: '3페이지' })).toHaveAttribute('aria-current', 'page');
  });

  it('pageWindow elides long ranges', () => {
    expect(pageWindow(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageWindow(10, 20)).toEqual([1, 'gap', 9, 10, 11, 'gap', 20]);
    expect(pageWindow(1, 20)).toEqual([1, 2, 'gap', 20]);
  });
});

describe('diff parsing', () => {
  it('classifies unified diff lines', () => {
    expect(diffLines('diff --git a b\n--- a\n+++ b\n@@ -1 +1 @@\n-x\n+y\n z').map((l) => l.kind)).toEqual(['meta', 'meta', 'meta', 'hunk', 'del', 'add', 'ctx']);
  });
});

function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return writeText;
}

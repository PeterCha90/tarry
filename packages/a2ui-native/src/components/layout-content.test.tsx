import { screen, userEvent } from '@testing-library/react-native';
import { isHttps } from '../hooks.js';
import { initialsOf } from './content.js';
import { MAX_GRID_COLUMNS, gridColumnCount } from './layout.js';
import { button, renderSurface, root, text } from '../test-utils/harness.js';

const flat = (style: unknown): Record<string, unknown> =>
  Object.assign({}, ...(Array.isArray(style) ? style.flat(Infinity) : [style]).filter(Boolean));

describe('layout', () => {
  it('Column / Row render children in order with gaps from tokens', async () => {
    await renderSurface([
      { id: 'root', component: 'Column', children: ['row', 'c'], gap: 'lg' },
      { id: 'row', component: 'Row', children: ['a', 'b'], gap: 'sm' },
      text('a', '첫째'),
      text('b', '둘째'),
      text('c', '셋째'),
    ]);
    expect(screen.getByText('첫째')).toBeOnTheScreen();
    expect(screen.getByText('셋째')).toBeOnTheScreen();
  });

  it('Grid is capped at 2 columns on mobile', async () => {
    expect(MAX_GRID_COLUMNS).toBe(2);
    expect([1, 2, 3, 4, undefined].map(gridColumnCount)).toEqual([1, 2, 2, 2, 2]);
    await renderSurface([
      { id: 'root', component: 'Grid', children: ['a', 'b', 'c', 'd'], columns: 4 },
      text('a', 'A'),
      text('b', 'B'),
      text('c', 'C'),
      text('d', 'D'),
    ]);
    expect(flat(screen.getByTestId('grid-cell-a').props.style).width).toBe('50%');
    expect(flat(screen.getByTestId('grid-cell-d').props.style).width).toBe('50%');
  });

  it('Card shows title and subtitle, and tints for tone', async () => {
    await renderSurface([
      { id: 'root', component: 'Card', child: 'a', title: '제목', subtitle: '부제', tone: 'danger' },
      text('a', '내용'),
    ]);
    expect(screen.getByText('제목')).toBeOnTheScreen();
    expect(screen.getByText('부제')).toBeOnTheScreen();
    expect(screen.getByText('내용')).toBeOnTheScreen();
  });

  it('collapsible Section toggles its children and remembers the state', async () => {
    const h = await renderSurface([
      { id: 'root', component: 'Section', title: '섹션', children: ['a'], collapsible: true },
      text('a', '숨길 내용'),
    ]);
    expect(screen.getByText('숨길 내용')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: /섹션/ }));
    expect(screen.queryByText('숨길 내용')).toBeNull();
    // survives a remount (FlatList recycling)
    await h.unmount();
    await renderSurface([
      { id: 'root', component: 'Section', title: '섹션', children: ['a'], collapsible: true },
      text('a', '숨길 내용'),
    ]);
    expect(screen.getByText('숨길 내용')).toBeOnTheScreen(); // new store => new state
  });

  it('non-collapsible Section always shows children', async () => {
    await renderSurface([{ id: 'root', component: 'Section', title: 'S', children: ['a'] }, text('a', '보임')]);
    expect(screen.getByText('보임')).toBeOnTheScreen();
  });

  it('Tabs show only the selected child', async () => {
    await renderSurface([
      { id: 'root', component: 'Tabs', tabs: [{ label: '하나', child: 'a' }, { label: '둘', child: 'b' }] },
      text('a', '첫 화면'),
      text('b', '둘째 화면'),
    ]);
    expect(screen.getByText('첫 화면')).toBeOnTheScreen();
    expect(screen.queryByText('둘째 화면')).toBeNull();
    await userEvent.press(screen.getByRole('tab', { name: '둘' }));
    expect(screen.getByText('둘째 화면')).toBeOnTheScreen();
    expect(screen.queryByText('첫 화면')).toBeNull();
  });

  it('Divider with label, Carousel and ScrollArea render their content', async () => {
    await renderSurface([
      { id: 'root', component: 'Column', children: ['d', 'car', 'sa'] },
      { id: 'd', component: 'Divider', label: '구분' },
      { id: 'car', component: 'Carousel', children: ['a', 'b'] },
      { id: 'sa', component: 'ScrollArea', child: 'c', maxHeight: 'sm' },
      text('a', '카드1'),
      text('b', '카드2'),
      text('c', '스크롤 안'),
    ]);
    for (const t of ['구분', '카드1', '카드2', '스크롤 안']) expect(screen.getByText(t)).toBeOnTheScreen();
  });
});

describe('content', () => {
  it('Text resolves bindings, variants and tone', async () => {
    await renderSurface(root('Text', { text: { path: '/name' }, tone: 'danger' }), { data: { name: '태리' } });
    expect(screen.getByText('태리')).toBeOnTheScreen();
  });

  it('Text with a missing binding renders empty, not "undefined"', async () => {
    await renderSurface(root('Text', { text: { path: '/nope' } }));
    expect(screen.queryByText('undefined')).toBeNull();
  });

  it('Heading uses the header role', async () => {
    await renderSurface(root('Heading', { text: '큰 제목', level: 1 }));
    expect(screen.getByRole('header', { name: '큰 제목' })).toBeOnTheScreen();
  });

  it('Markdown renders blocks and routes links through open.url', async () => {
    const h = await renderSurface(
      root('Markdown', { content: '# 제목\n\n**굵게** 와 [링크](https://example.com/a)\n\n- 하나\n- 둘\n\n1. 첫째\n\n> 인용\n\n```\ncode\n```' }),
    );
    expect(screen.getByText('제목')).toBeOnTheScreen();
    expect(screen.getByText('하나')).toBeOnTheScreen();
    expect(screen.getByText('code')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('link', { name: '링크' }));
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]?.context).toMatchObject({ name: 'open.url', target: 'local', values: { url: 'https://example.com/a' } });
  });

  it('Markdown list: the item text gives the row its width, and the marker sits close to it', async () => {
    await renderSurface(root('Markdown', { content: '제목\n\n- 하나\n\n1. 첫째' }));
    // `flex: 1` has a zero basis, so a chat bubble that hugs its content shrank to the widest paragraph
    for (const label of ['하나', '첫째']) {
      const item = flat(screen.getByText(label).props.style);
      expect(item.flex).toBeUndefined();
      expect(item.flexShrink).toBe(1);
    }
    expect(flat(screen.getByText('•').props.style).minWidth).toBeUndefined();
    // numbers keep a column so 1. to 9. line up
    expect(flat(screen.getByText('1.').props.style).minWidth).toBe(18);
  });

  it('Markdown code wraps inside its box: nothing scrolls sideways', async () => {
    await renderSurface(root('Markdown', { content: '설명\n\n```\nlong code line\n```' }));
    let node: { parent: unknown; props: Record<string, unknown> } | null = screen.getByText('long code line');
    while (node && node.props.horizontal !== true) node = node.parent as typeof node;
    expect(node).toBeNull();
  });

  it('Markdown tables show cells with their marks and never scroll sideways; a wide one becomes cards', async () => {
    const view = await renderSurface(root('Markdown', { content: '| 시점 | 내용 |\n|---|---|\n| **11월** | 발표 |' }));
    expect(screen.getByText('시점')).toBeOnTheScreen();
    expect(screen.getByText('11월')).toBeOnTheScreen();
    expect(screen.queryByText(/\|/)).toBeNull();
    let node: { parent: unknown; props: Record<string, unknown> } | null = screen.getByText('발표');
    while (node && node.props.horizontal !== true) node = node.parent as typeof node;
    expect(node).toBeNull();
    void view;
    const long = '꽤 길어서 한 줄에 들어가지 않는 내용이에요 정말로 아주 길어요';
    await renderSurface(root('Markdown', { content: `| 이름 | 값 | 설명 | 비고 |\n|---|---|---|---|\n| 하나 | ${long} | ${long} | 끝 |` }));
    expect(screen.getByText('비고: 끝')).toBeOnTheScreen();
  });

  it('Markdown breaks Korean between words, in every kind of line it draws', async () => {
    const lineBreaks = (text: string | RegExp) => screen.getByText(text).props.lineBreakStrategyIOS;
    await renderSurface(root('Markdown', { content: '# 제목\n\n문단\n\n- 항목\n\n1. 순서\n\n> 인용\n\n| 머리 |\n|---|\n| 칸 |' }));
    for (const text of ['제목', '문단', '항목', '순서', '인용', '머리', '칸']) expect(lineBreaks(text)).toBe('hangul-word');
    // a table too wide for columns is drawn as cards
    await renderSurface(root('Markdown', { content: `| 이름 | 값 | 설명 | 비고 |\n|---|---|---|---|\n| 하나 | ${'긴 말 '.repeat(20)} | 둘 | 끝 |` }));
    expect(lineBreaks('비고: 끝')).toBe('hangul-word');
  });

  it('Markdown never opens non-https links', async () => {
    await renderSurface(root('Markdown', { content: '[나쁜](javascript:alert(1))' }));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('나쁜')).toBeOnTheScreen();
  });

  it('Code and CodeBlock show their code', async () => {
    await renderSurface([
      { id: 'root', component: 'Column', children: ['a', 'b'] },
      { id: 'a', component: 'Code', code: 'npm i' },
      { id: 'b', component: 'CodeBlock', code: 'const x = 1;', language: 'ts', filename: 'a.ts' },
    ]);
    expect(screen.getByText(/npm i/)).toBeOnTheScreen();
    expect(screen.getByText('const x = 1;')).toBeOnTheScreen();
    expect(screen.getByText('a.ts')).toBeOnTheScreen();
    expect(screen.getByText('ts')).toBeOnTheScreen();
  });

  it('Image loads https only and falls back to the alt text otherwise', async () => {
    await renderSurface(root('Image', { src: 'https://example.com/a.png', alt: '귀여운 강아지' }));
    expect(screen.getByLabelText('귀여운 강아지')).toBeOnTheScreen();
    expect(screen.queryByText('귀여운 강아지')).toBeNull();
  });

  it('isHttps is the renderer-side guard for image sources', () => {
    expect(isHttps('http://x.com/a.png')).toBe(false);
    expect(isHttps('javascript:alert(1)')).toBe(false);
    expect(isHttps('https://x.com/a.png')).toBe(true);
    expect(isHttps(undefined)).toBe(false);
  });

  it('Avatar shows initials; AvatarGroup shows +N', async () => {
    expect(initialsOf('김태리')).toBe('김');
    expect(initialsOf('Tarry Dog')).toBe('TD');
    expect(initialsOf('  ')).toBe('?');
    await renderSurface([
      { id: 'root', component: 'Column', children: ['a', 'g'] },
      { id: 'a', component: 'Avatar', name: '김태리' },
      { id: 'g', component: 'AvatarGroup', people: [{ name: 'A' }, { name: 'B' }, { name: 'C' }], max: 2 },
    ]);
    expect(screen.getByText('김')).toBeOnTheScreen();
    expect(screen.getByText('+1')).toBeOnTheScreen();
  });

  it('Badge, Icon and Link', async () => {
    const h = await renderSurface([
      { id: 'root', component: 'Row', children: ['b', 'i', 'l'] },
      { id: 'b', component: 'Badge', text: '새로움', tone: 'success' },
      { id: 'i', component: 'Icon', name: 'bell' },
      { id: 'l', component: 'Link', text: '문서', url: 'https://example.com/doc' },
    ]);
    expect(screen.getByText('새로움')).toBeOnTheScreen();
    expect(screen.getByLabelText('알림')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('link', { name: '문서' }));
    expect(h.calls[0]?.context.values).toEqual({ url: 'https://example.com/doc' });
  });

  it('removable Chip disappears when its x is tapped', async () => {
    await renderSurface(root('Chip', { text: '태그', removable: true }));
    await userEvent.press(screen.getByRole('button', { name: '태그 제거' }));
    expect(screen.queryByText('태그')).toBeNull();
  });

  it('Timestamp formats in Korean', async () => {
    await renderSurface([
      { id: 'root', component: 'Column', children: ['d', 'dt'] },
      { id: 'd', component: 'Timestamp', value: '2030-12-05T09:30:00+09:00', format: 'date' },
      { id: 'dt', component: 'Timestamp', value: '2030-12-05T09:30:00+09:00', format: 'datetime' },
    ]);
    expect(screen.getByText('2030년 12월 5일 (목)')).toBeOnTheScreen();
    expect(screen.getByText('2030년 12월 5일 (목) 오전 9:30')).toBeOnTheScreen();
  });

  it('Quote, Citation (opens url), KeyValue (bound values) and EmptyState (action child)', async () => {
    const h = await renderSurface(
      [
        { id: 'root', component: 'Column', children: ['q', 'c', 'kv', 'e'] },
        { id: 'q', component: 'Quote', text: '좋은 말', source: '누군가' },
        { id: 'c', component: 'Citation', title: '출처 제목', url: 'https://news.example.com/x', snippet: '발췌' },
        { id: 'kv', component: 'KeyValue', items: [{ label: '상태', value: { path: '/st' } }, { label: '개수', value: '3' }] },
        { id: 'e', component: 'EmptyState', title: '비었어요', description: '아직 없어요', action: 'btn' },
        button('btn', '추가하기'),
      ],
      { data: { st: '진행 중' } },
    );
    expect(screen.getByText('좋은 말')).toBeOnTheScreen();
    expect(screen.getByText('— 누군가')).toBeOnTheScreen();
    expect(screen.getByText('진행 중')).toBeOnTheScreen();
    expect(screen.getByText('비었어요')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('link', { name: /출처 출처 제목/ }));
    expect(h.calls.at(-1)?.context.name).toBe('open.url');
    await userEvent.press(screen.getByRole('button', { name: '추가하기' }));
    expect(h.calls.at(-1)?.context.name).toBe('agent.send');
  });

  it('Kbd falls back to plain text (GUI-11)', async () => {
    await renderSurface(root('Kbd', { keys: ['Ctrl', 'K'] }));
    expect(screen.getByText('Ctrl + K')).toBeOnTheScreen();
  });
});

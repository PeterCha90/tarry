import { monthGrid, parseMonth, dayKey } from './calendar.js';
import {
  addDays,
  displayValue,
  formatBytes,
  formatClock,
  formatCompact,
  formatDateKo,
  formatNumber,
  formatRelativeKo,
  formatTimeKo,
  parseDateLike,
  parseIsoDate,
  toIsoDate,
  toLocalIso,
} from './format.js';
import { dueTone, eventTimeLabel, eventsOnDay, filterBookmarks, filterTodos, overlaps, sortTodos } from './logic.js';
import { inlinePlainText, markdownPreview, parseInline, parseMarkdown } from './markdown.js';
import { bookmark, event, todo } from './test-utils/harness.js';

describe('markdown', () => {
  it('parses blocks', () => {
    const blocks = parseMarkdown('# 제목\n\n본문 줄1\n줄2\n\n- a\n- b\n  - c\n\n1. x\n2. y\n\n> 인용\n\n---\n\n```ts\nlet a = 1;\n```');
    expect(blocks.map((b) => b.t)).toEqual(['heading', 'paragraph', 'list', 'list', 'quote', 'rule', 'code']);
    expect(blocks[0]).toMatchObject({ t: 'heading', level: 1 });
    expect(blocks[2]).toMatchObject({ t: 'list', items: [{ ordered: false, indent: 0 }, { indent: 0 }, { indent: 1 }] });
    expect(blocks[3]).toMatchObject({ items: [{ ordered: true, index: 1 }, { ordered: true, index: 2 }] });
    expect(blocks[6]).toEqual({ t: 'code', lang: 'ts', text: 'let a = 1;' });
  });

  it('parses tables: alignment, escaped pipes, missing cells, and what is around them', () => {
    const blocks = parseMarkdown('일정\n| 시점 | 내용 |\n|---|:-:|\n| **11.17** | a \\| b<br>c |\n| 12월 |\n\n끝');
    expect(blocks.map((b) => b.t)).toEqual(['paragraph', 'table', 'paragraph']);
    expect(blocks[1]).toEqual({
      t: 'table',
      align: ['left', 'center'],
      head: [[{ t: 'text', text: '시점' }], [{ t: 'text', text: '내용' }]],
      rows: [
        [[{ t: 'bold', children: [{ t: 'text', text: '11.17' }] }], [{ t: 'text', text: 'a | b\nc' }]],
        [[{ t: 'text', text: '12월' }], []],
      ],
    });
    // no outer pipes; a heading ends it
    expect(parseMarkdown('a | b\n--|--:\n1 | 2\n## 다음')).toMatchObject([{ t: 'table', align: ['left', 'right'], rows: [[[{ text: '1' }], [{ text: '2' }]]] }, { t: 'heading' }]);
    // still arriving, a rule, or plain text with a pipe: no table
    expect(parseMarkdown('| a | b |').map((b) => b.t)).toEqual(['paragraph']);
    expect(parseMarkdown('a | b\n---').map((b) => b.t)).toEqual(['paragraph', 'rule']);
    expect(parseMarkdown('| a | b |\n|---|').map((b) => b.t)).toEqual(['paragraph']);
    expect(inlinePlainText(markdownPreview('| a | b |\n|---|---|\n| 1 | 2 |'))).toBe('a b 1 2');
  });

  it('parses inline marks and nesting', () => {
    expect(parseInline('a **b `c`** d')).toMatchObject([{ t: 'text', text: 'a ' }, { t: 'bold', children: [{ t: 'text', text: 'b ' }, { t: 'code', text: 'c' }] }, { t: 'text', text: ' d' }]);
    expect(parseInline('`x*y*`')).toEqual([{ t: 'code', text: 'x*y*' }]);
    // bold right before a Korean particle: CommonMark would leave the asterisks, both Tarry renderers bold it
    expect(parseInline('100%에서 **80%**로 낮췄어요')).toMatchObject([{ t: 'text', text: '100%에서 ' }, { t: 'bold', children: [{ t: 'text', text: '80%' }] }, { t: 'text', text: '로 낮췄어요' }]);
    expect(parseInline('가격은**(약 3만 원)**입니다')).toMatchObject([{ t: 'text', text: '가격은' }, { t: 'bold', children: [{ t: 'text', text: '(약 3만 원)' }] }, { t: 'text', text: '입니다' }]);
    expect(parseInline('~~gone~~')).toMatchObject([{ t: 'strike' }]);
    expect(parseInline('snake_case_name')).toEqual([{ t: 'text', text: 'snake_case_name' }]);
    expect(parseInline('_em_')).toMatchObject([{ t: 'italic' }]);
  });

  it('only http(s) links become links; everything else is text (no scheme injection)', () => {
    expect(parseInline('[a](https://x.com/a_(b))')).toMatchObject([{ t: 'link', url: 'https://x.com/a_(b)' }]);
    expect(parseInline('[다나와](http://m.danawa.com/p.html?code=1&cate=2)')).toMatchObject([{ t: 'link', url: 'http://m.danawa.com/p.html?code=1&cate=2' }]);
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'tarry://x', '//x.com']) {
      const nodes = parseInline(`[t](${bad})`);
      expect(nodes.some((n) => n.t === 'link')).toBe(false);
    }
  });

  it('autolinks bare URLs like GFM, without breaking them on _ or *', () => {
    expect(parseInline('https://react.dev 나중에 볼래')).toEqual([
      { t: 'link', url: 'https://react.dev', children: [{ t: 'text', text: 'https://react.dev' }] },
      { t: 'text', text: ' 나중에 볼래' },
    ]);
    expect(parseInline('see https://x.com/a_b_c*d, ok')).toMatchObject([
      { t: 'text', text: 'see ' },
      { t: 'link', url: 'https://x.com/a_b_c*d' },
      { t: 'text', text: ', ok' },
    ]);
    expect(parseInline('(https://x.com/wiki/A_(b)) end.')).toMatchObject([{ t: 'text', text: '(' }, { t: 'link', url: 'https://x.com/wiki/A_(b)' }, { t: 'text', text: ') end.' }]);
    expect(parseInline('www.naver.com')).toMatchObject([{ t: 'link', url: 'http://www.naver.com' }]);
    expect(parseInline('<https://a.io/x>')).toMatchObject([{ t: 'link', url: 'https://a.io/x' }]);
    // a host without a dot is not a link, and does not hide a later one
    expect(parseInline('http://localhost then https://b.io')).toMatchObject([{ t: 'text', text: 'http://localhost then ' }, { t: 'link', url: 'https://b.io' }]);
    // the label of a Markdown link is not linked again
    expect(parseInline('[https://a.io](https://a.io)')).toEqual([{ t: 'link', url: 'https://a.io', children: [{ t: 'text', text: 'https://a.io' }] }]);
    expect(parseInline('javascript:alert(1)')).toEqual([{ t: 'text', text: 'javascript:alert(1)' }]);
  });

  it('does not interpret HTML and handles unterminated markup', () => {
    expect(parseInline('<script>alert(1)</script>')).toEqual([{ t: 'text', text: '<script>alert(1)</script>' }]);
    expect(parseInline('**oops')).toEqual([{ t: 'text', text: '**oops' }]);
    expect(parseMarkdown('```\nunterminated')).toEqual([{ t: 'code', lang: '', text: 'unterminated' }]);
    expect(parseMarkdown('')).toEqual([]);
    expect(parseMarkdown('\r\n# a\r\n')).toMatchObject([{ t: 'heading' }]);
  });
});

describe('format', () => {
  const now = new Date(2026, 11, 5, 12, 0, 0); // Sat 2026-12-05 12:00 local
  it('dates and times', () => {
    expect(formatDateKo(new Date(2026, 11, 5), now)).toBe('12월 5일 (토)');
    expect(formatDateKo(new Date(2027, 0, 1), now)).toBe('2027년 1월 1일 (금)');
    expect(formatTimeKo(new Date(2026, 0, 1, 0, 5))).toBe('오전 12:05');
    expect(formatTimeKo(new Date(2026, 0, 1, 12, 0))).toBe('오후 12:00');
    expect(formatTimeKo(new Date(2026, 0, 1, 15, 30))).toBe('오후 3:30');
  });
  it('relative time', () => {
    expect(formatRelativeKo(new Date(now.getTime() - 10_000), now)).toBe('방금 전');
    expect(formatRelativeKo(new Date(now.getTime() + 10_000), now)).toBe('곧');
    expect(formatRelativeKo(new Date(now.getTime() - 5 * 60_000), now)).toBe('5분 전');
    expect(formatRelativeKo(new Date(now.getTime() + 3 * 3_600_000), now)).toBe('3시간 뒤');
    expect(formatRelativeKo(addDays(now, -1), now)).toBe('어제');
    expect(formatRelativeKo(addDays(now, 1), now)).toBe('내일');
    expect(formatRelativeKo(addDays(now, -3), now)).toBe('3일 전');
    expect(formatRelativeKo(addDays(now, 30), now)).toBe('2027년 1월 4일 (월)');
  });
  it('numbers', () => {
    expect(formatNumber(1234567.891)).toBe('1,234,567.89');
    expect(formatNumber(-1000)).toBe('-1,000');
    expect(formatNumber(5, 2)).toBe('5');
    expect(formatCompact(12_000)).toBe('1.2만');
    expect(formatCompact(250_000_000)).toBe('2.5억');
    expect(formatCompact(1500)).toBe('1,500');
    expect(formatCompact(0.25)).toBe('0.3');
    expect(formatBytes(512)).toBe('512B');
    expect(formatBytes(2048)).toBe('2KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5MB');
    expect(formatClock(3725)).toBe('01:02:05');
    expect(formatClock(65)).toBe('01:05');
    expect(formatClock(-5)).toBe('00:00');
  });
  it('displayValue', () => {
    expect(displayValue(null)).toBe('-');
    expect(displayValue(true)).toBe('예');
    expect(displayValue(1200)).toBe('1,200');
    expect(displayValue({ a: 1 })).toBe('{"a":1}');
  });
  it('local ISO helpers round-trip in the device time zone', () => {
    const d = new Date(2026, 11, 5, 9, 30);
    expect(toIsoDate(d)).toBe('2026-12-05');
    expect(toLocalIso(d)).toBe('2026-12-05T09:30:00+09:00');
    expect(parseIsoDate('2026-02-30')).toBeNull();
    expect(parseIsoDate('2026-12-05')?.getDate()).toBe(5);
    expect(parseDateLike('2026-12-05T00:00:00+09:00')?.getDate()).toBe(5);
    expect(parseDateLike('garbage')).toBeNull();
  });
});

describe('calendar', () => {
  it('monthGrid returns whole Sunday-first weeks containing the month', () => {
    const weeks = monthGrid(2026, 11); // December 2026
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0]![0]!.date.getDay()).toBe(0);
    const inMonth = weeks.flat().filter((c) => c.inMonth);
    expect(inMonth).toHaveLength(31);
    expect(inMonth[0]!.date.getDate()).toBe(1);
    expect(weeks).toHaveLength(5);
  });
  it('parseMonth / dayKey', () => {
    expect(parseMonth('2026-12')).toEqual({ year: 2026, month: 11 });
    expect(parseMonth('2026-13')).toBeNull();
    expect(parseMonth('x')).toBeNull();
    expect(dayKey(new Date(2026, 0, 2, 23, 59))).toBe('2026-01-02');
  });
});

describe('todo logic', () => {
  const now = new Date(2026, 11, 5, 12, 0);
  const at = (days: number, h = 12) => new Date(2026, 11, 5 + days, h).toISOString();
  const todos = [
    todo(1, { title: '어제', due_at: at(-1) }),
    todo(2, { title: '오늘 아침', due_at: at(0, 8) }),
    todo(3, { title: '오늘 저녁', due_at: at(0, 20) }),
    todo(4, { title: '3일 뒤', due_at: at(3) }),
    todo(5, { title: '8일 뒤', due_at: at(8) }),
    todo(6, { title: '없음' }),
    todo(7, { title: '끝', done: true, done_at: at(-2), due_at: at(0) }),
  ];
  const titles = (l: { title: string }[]) => l.map((t) => t.title);

  it('overdue: open todos due before now', () => {
    expect(titles(filterTodos(todos, 'overdue', now))).toEqual(['어제', '오늘 아침']);
  });
  it('today: open todos due today, earliest first', () => {
    expect(titles(filterTodos(todos, 'today', now))).toEqual(['오늘 아침', '오늘 저녁']);
  });
  it('week: today through the next 7 days, open only', () => {
    expect(titles(filterTodos(todos, 'week', now))).toEqual(['오늘 아침', '오늘 저녁', '3일 뒤']);
  });
  it('all: open by due date (none last), then done', () => {
    expect(titles(filterTodos(todos, 'all', now))).toEqual(['어제', '오늘 아침', '오늘 저녁', '3일 뒤', '8일 뒤', '없음', '끝']);
    expect(titles(filterTodos(todos, 'all', now, 2))).toEqual(['어제', '오늘 아침']);
  });
  it('sortTodos is stable and orders finished todos newest first', () => {
    const a = todo(1, { title: 'a', done: true, done_at: at(-3) });
    const b = todo(2, { title: 'b', done: true, done_at: at(-1) });
    expect(titles(sortTodos([a, b]))).toEqual(['b', 'a']);
    expect(titles(sortTodos([todo(3, { title: 'x' }), todo(4, { title: 'y' })]))).toEqual(['x', 'y']);
  });
  it('dueTone', () => {
    expect(dueTone(todos[0]!, now)).toBe('danger');
    expect(dueTone(todos[2]!, now)).toBe('warning');
    expect(dueTone(todos[3]!, now)).toBe('neutral');
    expect(dueTone(todos[5]!, now)).toBe('neutral');
    expect(dueTone(todos[6]!, now)).toBe('neutral');
  });
});

describe('bookmark and event logic', () => {
  it('filterBookmarks: unread only, newest first, limit', () => {
    const list = [
      bookmark(1, { is_read: true, created_at: '2026-12-01T00:00:00Z' }),
      bookmark(2, { created_at: '2026-12-02T00:00:00Z' }),
      bookmark(3, { created_at: '2026-12-03T00:00:00Z' }),
    ];
    expect(filterBookmarks(list, true).map((b) => b.title)).toEqual(['북마크 3', '북마크 2']);
    expect(filterBookmarks(list, false, 2).map((b) => b.title)).toEqual(['북마크 3', '북마크 2']);
  });

  it('eventsOnDay includes events spanning the day and sorts all-day first', () => {
    const day = new Date(2026, 11, 5);
    const evs = [
      event(1, { title: '저녁', start_at: new Date(2026, 11, 5, 19).toISOString(), end_at: new Date(2026, 11, 5, 20).toISOString() }),
      event(2, { title: '다음날', start_at: new Date(2026, 11, 6, 9).toISOString(), end_at: new Date(2026, 11, 6, 10).toISOString() }),
      event(3, { title: '밤샘', start_at: new Date(2026, 11, 4, 22).toISOString(), end_at: new Date(2026, 11, 5, 2).toISOString() }),
      event(4, { title: '종일', all_day: true, start_at: new Date(2026, 11, 5).toISOString(), end_at: new Date(2026, 11, 6).toISOString() }),
    ];
    expect(eventsOnDay(evs, day).map((e) => e.title)).toEqual(['밤샘', '종일', '저녁']);
  });

  it('eventsOnDay: an event ending exactly at midnight belongs to the previous day', () => {
    const e = event(1, { start_at: new Date(2026, 11, 5, 22).toISOString(), end_at: new Date(2026, 11, 6, 0).toISOString() });
    expect(eventsOnDay([e], new Date(2026, 11, 6))).toHaveLength(0);
    expect(eventsOnDay([e], new Date(2026, 11, 5))).toHaveLength(1);
  });

  it('overlaps is half-open', () => {
    const a = event(1, { start_at: '2026-12-05T10:00:00+09:00', end_at: '2026-12-05T11:00:00+09:00' });
    const touching = event(2, { start_at: '2026-12-05T11:00:00+09:00', end_at: '2026-12-05T12:00:00+09:00' });
    const inside = event(3, { start_at: '2026-12-05T10:30:00+09:00', end_at: '2026-12-05T10:45:00+09:00' });
    expect(overlaps(a, touching)).toBe(false);
    expect(overlaps(a, inside)).toBe(true);
    expect(eventTimeLabel(a)).toBe('오전 10:00 – 오전 11:00');
    expect(eventTimeLabel({ ...a, all_day: true })).toBe('하루 종일');
  });
});

describe('markdownPreview', () => {
  it('joins blocks into one run and keeps emphasis, without the marks', () => {
    const nodes = markdownPreview('## 이번 주\n\n할 일을 **정리**했어요.\n마감 순서예요.\n\n- 보고서 `초안`\n- [회의 자료](https://example.com)\n\n1. 첫째\n\n---\n\n```ts\nlet a = 1;\n```');
    expect(inlinePlainText(nodes)).toBe('이번 주 할 일을 정리했어요. 마감 순서예요. • 보고서 초안 • 회의 자료 1. 첫째 let a = 1;');
    expect(nodes[0]).toEqual({ t: 'bold', children: [{ t: 'text', text: '이번 주' }] });
    expect(nodes).toContainEqual({ t: 'bold', children: [{ t: 'text', text: '정리' }] });
    expect(nodes).toContainEqual({ t: 'code', text: '초안' });
    // nothing in a preview can be pressed: links are only their text
    expect(JSON.stringify(nodes)).not.toContain('"link"');
  });
  it('gives plain text back as one text node and nothing for empty text', () => {
    expect(markdownPreview('그냥 한 줄')).toEqual([{ t: 'text', text: '그냥 한 줄' }]);
    expect(markdownPreview('  \n ')).toEqual([]);
  });
});

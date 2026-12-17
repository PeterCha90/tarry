import type { CalendarEvent, GoogleCalendar, Todo } from '@tarry/shared';
import { filterFound } from './settings/FoundScreen';
import { describe, expect, it } from 'vitest';
import { filterBookmarks, hostOf } from './bookmark/BookmarkScreen';
import { buildCategoryTree, checkState, toggleNode } from './bookmark/categoryTree.logic';
import { eventsOnDay, layoutDay, monthMatrix, rangeLabel, visibleEvents, weekDays, writableCalendars } from './calendar/calendarLogic';
import { ALL_TAB, PAGE_SIZE, countByCategory, dueTone, paginate, selectTodos } from './todo/todoLogic';
import { formatWhen } from '../lib/format';
import { i18n } from '../i18n';

const todo = (id: string, o: Partial<Todo> = {}): Todo => ({
  id, user_id: 'u', category_id: null, title: id, due_at: null, done: false, done_at: null,
  created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', ...o,
});

describe('todo selection', () => {
  const list = [
    todo('a', { category_id: 'c1', due_at: '2026-12-10T00:00:00.000Z' }),
    todo('b', { category_id: 'c1', due_at: '2026-12-08T00:00:00.000Z', created_at: '2026-12-02T00:00:00.000Z' }),
    todo('c', { category_id: 'c2' }),
    todo('d', { category_id: 'c1', done: true, due_at: '2026-12-01T00:00:00.000Z' }),
    todo('e'),
  ];

  it('"전체" tab shows everything; category tab filters', () => {
    expect(selectTodos(list, { categoryId: ALL_TAB, sort: 'due', hideDone: false })).toHaveLength(5);
    expect(selectTodos(list, { categoryId: 'c1', sort: 'due', hideDone: false }).map((t) => t.id)).toEqual(['b', 'a', 'd']);
    expect(selectTodos(list, { categoryId: 'none', sort: 'due', hideDone: false }).map((t) => t.id)).toEqual(['e']);
  });

  it('sorts by due date (no date last, done sinks) or by creation', () => {
    expect(selectTodos(list, { categoryId: ALL_TAB, sort: 'due', hideDone: false }).map((t) => t.id)).toEqual(['b', 'a', 'c', 'e', 'd']);
    expect(selectTodos(list, { categoryId: ALL_TAB, sort: 'created', hideDone: false }).map((t) => t.id)[0]).toBe('b');
  });

  it('hide-done removes completed items and counts follow', () => {
    expect(selectTodos(list, { categoryId: ALL_TAB, sort: 'due', hideDone: true }).some((t) => t.done)).toBe(false);
    expect(countByCategory(list, true).get(ALL_TAB)).toBe(4);
    expect(countByCategory(list, false).get('c1')).toBe(3);
  });

  it('due tone: overdue = danger, within 24h = warning', () => {
    const now = new Date('2026-12-05T00:00:00.000Z');
    expect(dueTone(todo('x', { due_at: '2026-12-04T00:00:00.000Z' }), now)).toBe('danger');
    expect(dueTone(todo('x', { due_at: '2026-12-05T10:00:00.000Z' }), now)).toBe('warning');
    expect(dueTone(todo('x', { due_at: '2026-12-09T10:00:00.000Z' }), now)).toBe('neutral');
    expect(dueTone(todo('x', { due_at: '2026-12-04T00:00:00.000Z', done: true }), now)).toBe('neutral');
  });
});

describe('bookmark filtering', () => {
  const b = (id: string, o = {}) => ({ id, user_id: 'u', category_id: 'c', url: `https://${id}.dev/x`, title: id, description: null, thumbnail: null, is_read: false, created_at: '', updated_at: '', ...o });
  const list = [b('react', { description: '프론트엔드' }), b('tauri', { is_read: true, category_id: null }), b('figma')];
  it('filters by tab, read state and query', () => {
    expect(filterBookmarks(list, { checked: new Set(['none']), query: '', read: 'all' }).map((x) => x.id)).toEqual(['tauri']);
    expect(filterBookmarks(list, { checked: new Set<string>(), query: '', read: 'unread' }).map((x) => x.id)).toEqual(['react', 'figma']);
    expect(filterBookmarks(list, { checked: new Set<string>(), query: '프론트', read: 'all' }).map((x) => x.id)).toEqual(['react']);
    expect(filterBookmarks(list, { checked: new Set(['c']), query: 'FIG', read: 'all' }).map((x) => x.id)).toEqual(['figma']);
  });
  it('groups "A > B" names into a tree, and ticking a parent ticks everything under it', () => {
    const cats = [{ id: '1', name: '개발 > React' }, { id: '2', name: '생활' }, { id: '3', name: '개발 > AI 에이전트' }, { id: '4', name: '개발' }];
    const tree = buildCategoryTree(cats, new Map([['1', 2], ['3', 1], ['4', 1]]));
    expect(tree.map((n) => [n.name, n.count, n.children.map((c) => c.name)])).toEqual([['개발', 4, ['React', 'AI 에이전트']], ['생활', 0, []]]);
    const dev = tree[0]!;
    const all = toggleNode(new Set(['2']), dev);
    expect([...all].sort()).toEqual(['1', '2', '3', '4']);
    expect(checkState(all, dev)).toBe('on');
    const some = toggleNode(all, dev.children[0]!);
    expect(checkState(some, dev)).toBe('some');
    expect([...toggleNode(all, dev)]).toEqual(['2']);
  });
  it('hostOf strips www and survives bad urls', () => {
    expect(hostOf('https://www.react.dev/blog')).toBe('react.dev');
    expect(hostOf('not a url')).toBe('not a url');
  });
});

describe('calendar logic', () => {
  const ev = (id: string, s: string, e: string, all = false): CalendarEvent => ({
    id, user_id: 'u', google_event_id: null, calendar_id: 'primary', title: id, description: null, location: null, all_day: all,
    start_at: new Date(s).toISOString(), end_at: new Date(e).toISOString(), synced_at: null, created_at: '', updated_at: '',
  });

  it('month matrix is 6x7 starting on a Sunday and contains the 1st', () => {
    const m = monthMatrix(new Date(2026, 11, 15));
    expect(m).toHaveLength(6);
    expect(m.every((r) => r.length === 7)).toBe(true);
    expect(m[0]![0]!.getDay()).toBe(0);
    expect(m.flat().some((d) => d.getMonth() === 11 && d.getDate() === 1)).toBe(true);
  });

  it('week days start on Sunday', () => {
    const w = weekDays(new Date(2026, 11, 9));
    expect(w[0]!.getDate()).toBe(6);
    expect(w[6]!.getDate()).toBe(12);
  });

  it('events on a day include multi-day and all-day events', () => {
    const list = [
      ev('a', '2026-12-05T10:00', '2026-12-05T11:00'),
      ev('multi', '2026-12-04T22:00', '2026-12-06T02:00'),
      // all-day rows are stored at 00:00 UTC of their date (end exclusive), as Google sync writes them
      ev('all', '2026-12-05T00:00:00Z', '2026-12-06T00:00:00Z', true),
      ev('other', '2026-12-07T10:00', '2026-12-07T11:00'),
    ];
    expect(eventsOnDay(list, new Date(2026, 11, 5)).map((e) => e.id)).toEqual(['all', 'multi', 'a']);
    expect(eventsOnDay(list, new Date(2026, 11, 7)).map((e) => e.id)).toEqual(['other']);
  });

  it('shows an all-day event on its date only (not the next day in UTC+ time zones)', () => {
    const list = [ev('birthday', '2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z', true)];
    expect(eventsOnDay(list, new Date(2026, 11, 3)).map((e) => e.id)).toEqual(['birthday']);
    expect(eventsOnDay(list, new Date(2026, 11, 4))).toEqual([]);
    expect(eventsOnDay(list, new Date(2026, 11, 2))).toEqual([]);
  });

  it('overlapping events share columns, separate ones do not', () => {
    const list = [
      ev('a', '2026-12-05T10:00', '2026-12-05T12:00'),
      ev('b', '2026-12-05T11:00', '2026-12-05T13:00'),
      ev('c', '2026-12-05T15:00', '2026-12-05T16:00'),
    ];
    const p = layoutDay(list, new Date(2026, 11, 5));
    const by = Object.fromEntries(p.map((x) => [x.event.id, x]));
    expect(by.a!.cols).toBe(2);
    expect(by.b!.cols).toBe(2);
    expect(by.a!.col).not.toBe(by.b!.col);
    expect(by.c!.cols).toBe(1);
    expect(by.a!.top).toBe(600);
    expect(by.a!.height).toBe(120);
  });

  it('range label', () => {
    expect(rangeLabel('month', new Date(2026, 11, 5))).toBe('2026년 12월');
    expect(rangeLabel('week', new Date(2026, 11, 9))).toBe('2026년 12월 6일 – 12일');
    expect(rangeLabel('week', new Date(2026, 11, 30))).toContain('–');
  });
});

describe('todo manual sort', () => {
  const view = { categoryId: ALL_TAB, sort: 'manual', hideDone: false } as const;
  const ids = (l: Todo[]) => selectTodos(l, view).map((t) => t.id);

  it('puts done tasks last, then orders by sort_order, smaller first', () => {
    const list = [todo('a', { sort_order: 30 }), todo('d', { done: true, sort_order: -100 }), todo('b', { sort_order: 10 }), todo('c', { sort_order: 20 })];
    expect(ids(list)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('counts a missing sort_order as minus the creation time', () => {
    const old = todo('old', { created_at: '2026-12-01T00:00:00.000Z' });
    const fresh = todo('fresh', { created_at: '2026-12-03T00:00:00.000Z' });
    expect(ids([old, fresh])).toEqual(['fresh', 'old']);
    // an explicit place is compared with that implied one
    const placed = todo('placed', { sort_order: -Date.parse('2026-12-02T00:00:00.000Z') });
    expect(ids([old, placed, fresh])).toEqual(['fresh', 'placed', 'old']);
  });

  it('breaks ties newest first', () => {
    const a = todo('a', { sort_order: 5, created_at: '2026-12-01T00:00:00.000Z' });
    const b = todo('b', { sort_order: 5, created_at: '2026-12-02T00:00:00.000Z' });
    expect(ids([a, b])).toEqual(['b', 'a']);
  });
});

describe('todo pagination', () => {
  const list = Array.from({ length: 19 }, (_, i) => i);
  it('slices pages of PAGE_SIZE', () => {
    expect(PAGE_SIZE).toBe(8);
    expect(paginate(list, 0)).toEqual({ items: [0, 1, 2, 3, 4, 5, 6, 7], page: 0, pageCount: 3 });
    expect(paginate(list, 2)).toEqual({ items: [16, 17, 18], page: 2, pageCount: 3 });
  });
  it('clamps out-of-range pages', () => {
    expect(paginate(list, 9).page).toBe(2);
    expect(paginate(list, -3).page).toBe(0);
    expect(paginate(list, Number.NaN).page).toBe(0);
  });
  it('has one empty page for an empty list and exact multiples do not add a page', () => {
    expect(paginate([], 4)).toEqual({ items: [], page: 0, pageCount: 1 });
    expect(paginate(list.slice(0, 8), 0).pageCount).toBe(1);
    expect(paginate(list.slice(0, 16), 1).pageCount).toBe(2);
  });
});

describe('memory dates', () => {
  const now = new Date(2026, 11, 7, 22, 0);
  it('says today / yesterday with the time, and the year only for another year', () => {
    expect(formatWhen(new Date(2026, 11, 7, 16, 45).toISOString(), now)).toBe('오늘 오후 4:45');
    expect(formatWhen(new Date(2026, 11, 6, 9, 5).toISOString(), now)).toBe('어제 오전 9:05');
    expect(formatWhen(new Date(2026, 11, 5, 12, 0).toISOString(), now)).toBe('12월 5일 (토) 오후 12:00');
    expect(formatWhen(new Date(2025, 11, 31, 23, 0).toISOString(), new Date(2026, 0, 1, 1, 0))).toBe('2025년 12월 31일 (수)');
    expect(formatWhen('nope', now)).toBeNull();
  });
  it('follows the UI language', async () => {
    await i18n.changeLanguage('en');
    try {
      expect(formatWhen(new Date(2026, 11, 7, 16, 45).toISOString(), now)).toBe('Today 4:45 PM');
      expect(formatWhen(new Date(2025, 11, 31, 23, 0).toISOString(), now)).toBe('Wed, Dec 31, 2025');
    } finally {
      await i18n.changeLanguage('ko');
    }
  });
});

describe('calendar sync switches', () => {
  const cal = (id: string, o: Partial<GoogleCalendar> = {}): GoogleCalendar => ({
    user_id: 'u', calendar_id: id, summary: id, color: null, access_role: 'owner', is_primary: false,
    selected: true, hidden: false, last_synced_at: null, sync_error: null, ...o,
  } as GoogleCalendar);
  const ev = (id: string, calendar_id: string, google_event_id: string | null): CalendarEvent => ({
    id, user_id: 'u', google_event_id, calendar_id, title: id, description: null, location: null, all_day: false,
    start_at: '2026-12-10T01:00:00.000Z', end_at: '2026-12-10T02:00:00.000Z', synced_at: null, created_at: '', updated_at: '',
  });

  it('a hidden calendar hides every event', () => {
    const events = [ev('a', 'primary', 'g1'), ev('b', 'primary', null)];
    expect(visibleEvents(events, [cal('primary', { is_primary: true, hidden: true })])).toEqual([]);
  });

  it('a deselected calendar drops events Google has and keeps Tarry-only ones', () => {
    const events = [ev('a', 'primary', 'g1'), ev('b', 'primary', null), ev('c', 'other', 'g2'), ev('d', 'unknown', 'g3')];
    const cals = [cal('primary', { is_primary: true, selected: false }), cal('other')];
    expect(visibleEvents(events, cals).map((e) => e.id)).toEqual(['b', 'c', 'd']);
  });

  it('new events can go to a deselected primary, not to other deselected calendars', () => {
    const cals = [cal('primary', { is_primary: true, selected: false }), cal('off', { selected: false }), cal('on'), cal('ro', { access_role: 'reader' })];
    expect(writableCalendars(cals).map((c) => c.calendar_id)).toEqual(['primary', 'on']);
  });
});

describe('filterFound', () => {
  const found = {
    skills: [
      { name: 'pdf-tools', description: 'PDF 합치기와 나누기', path: '/Users/x/.claude/skills/pdf-tools', from: 'claude-code' as const },
      { name: 'Slides', description: 'Make a deck', path: '/Users/x/.codex/skills/slides', from: 'codex' as const },
    ],
    mcp: [
      { name: 'github', type: 'http' as const, from: 'claude-code' as const, target: 'https://api.example.com/mcp' },
      { name: 'files', type: 'stdio' as const, from: 'claude-code' as const },
    ],
  };
  const names = (q: string) => {
    const r = filterFound(found, q);
    return [r.skills.map((x) => x.name), r.mcp.map((x) => x.name)];
  };

  it('returns everything for an empty or blank query', () => {
    expect(names('')).toEqual([['pdf-tools', 'Slides'], ['github', 'files']]);
    expect(names('   ')).toEqual([['pdf-tools', 'Slides'], ['github', 'files']]);
  });

  it('matches name, description, kind, source and target without caring about case', () => {
    expect(names('SLIDES')).toEqual([['Slides'], []]);
    expect(names('합치기')).toEqual([['pdf-tools'], []]);
    expect(names('stdio')).toEqual([[], ['files']]);
    expect(names('codex')).toEqual([['Slides'], []]);
    expect(names('example.com')).toEqual([[], ['github']]);
  });

  it('needs every word to match', () => {
    expect(names('claude pdf')).toEqual([['pdf-tools'], []]);
    expect(names('claude nothing')).toEqual([[], []]);
  });

  it('does not match on the folder path of a skill', () => {
    expect(names('Users')).toEqual([[], []]);
  });
});

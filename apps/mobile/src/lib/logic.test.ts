import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Bookmark, CalendarEvent, Todo } from '@tarry/shared';
import { DOG_ART, dogArtById } from '@/assets/dogArt';
import { formatAgo, formatDue, formatEventRange, formatStorageSize, formatTime, formatWhen, hostOf, isUrl } from './format';
import { planMessage } from './planMessage';
import { visibleTodos, dueState } from '@/features/todo/todoLogic';
import { visibleBookmarks } from '@/features/bookmark/bookmarkLogic';
import { eventsOnDay, monthGrid, shiftCursor, weekDays } from '@/features/calendar/calendarLogic';
import { subscriptionLabel } from '@/features/settings/subscription';

const base = { user_id: 'u', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' };
const todo = (o: Partial<Todo>): Todo => ({ ...base, id: o.title ?? 'x', category_id: null, title: 't', due_at: null, done: false, done_at: null, ...o });
const NOW = new Date(2026, 11, 5, 9, 0).getTime();

describe('format', () => {
  it('formats times in Korean 12h', () => {
    expect(formatTime(new Date(2026, 11, 5, 0, 5))).toBe('오전 12:05');
    expect(formatTime(new Date(2026, 11, 5, 15, 30))).toBe('오후 3:30');
  });
  it('labels relative days', () => {
    expect(formatDue(new Date(2026, 11, 5, 15, 0).toISOString(), NOW)).toBe('오늘 오후 3:00');
    expect(formatDue(new Date(2026, 11, 6, 9, 0).toISOString(), NOW)).toBe('내일 오전 9:00');
    expect(formatDue(new Date(2026, 11, 9, 9, 0).toISOString(), NOW)).toBe('12월 9일 (수) 오전 9:00');
  });
  it('formats event ranges', () => {
    expect(formatEventRange(new Date(2026, 11, 5, 10, 0).toISOString(), new Date(2026, 11, 5, 11, 0).toISOString(), false)).toBe('오전 10:00 - 오전 11:00');
    expect(formatEventRange('2026-12-05T00:00:00Z', '2026-12-06T00:00:00Z', true)).toBe('하루 종일');
  });
  it('sizes of the file drawer', () => {
    expect(formatStorageSize(335544320)).toBe('320MB');
    expect(formatStorageSize(1073741824)).toBe('1GB');
    expect(formatStorageSize(1610612736)).toBe('1.5GB');
  });
  it('helpers', () => {
    expect(hostOf('https://www.react.dev/blog?x=1')).toBe('react.dev');
    expect(isUrl('https://a.co/x')).toBe(true);
    expect(isUrl('hello')).toBe(false);
    expect(formatAgo(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe('5분 전');
  });
  it('dates memories, with the year only when it differs', () => {
    expect(formatWhen(new Date(2026, 11, 5, 8, 15).toISOString(), NOW)).toBe('오늘 오전 8:15');
    expect(formatWhen(new Date(2026, 11, 4, 16, 45).toISOString(), NOW)).toBe('어제 오후 4:45');
    expect(formatWhen(new Date(2026, 10, 30, 9, 0).toISOString(), NOW)).toBe('11월 30일 (월) 오전 9:00');
    expect(formatWhen(new Date(2025, 11, 31, 9, 0).toISOString(), NOW)).toBe('2025년 12월 31일 (수)');
    expect(formatWhen('', NOW)).toBeNull();
    expect(formatWhen(null, NOW)).toBeNull();
    expect(formatWhen('not a date', NOW)).toBeNull();
  });
});

describe('plan message (NOTI-9)', () => {
  it('shows remaining time when reminders were skipped', () => {
    const plan = { schedule: [], skippedCount: 1, remainingText: '1시간 뒤 마감이에요', remainingMs: 3_600_000, targetPassed: false };
    expect(planMessage('할 일을 추가했어요', plan)).toBe('1시간 뒤 마감이에요 · 이미 지난 알림 1개는 건너뛰었어요.');
    expect(planMessage('할 일을 추가했어요', { ...plan, skippedCount: 0, schedule: [{ offset_min: 120, fire_at: 'x' }] })).toBe('할 일을 추가했어요 · 알림 1개를 예약했어요');
    expect(planMessage('끝', null)).toBe('끝');
  });
});

describe('todo list logic', () => {
  const list = [
    todo({ title: 'later', due_at: '2026-12-10T00:00:00Z', category_id: 'a' }),
    todo({ title: 'soon', due_at: '2026-12-06T00:00:00Z', category_id: 'a' }),
    todo({ title: 'nodue', created_at: '2026-12-04T00:00:00Z', category_id: 'b' }),
    todo({ title: 'done', done: true, due_at: '2026-12-01T00:00:00Z', category_id: 'a' }),
  ];
  it('sorts by due date with undated and done last', () => {
    expect(visibleTodos(list, { categoryId: 'all', hideDone: false, sort: 'due' }).map((t) => t.title)).toEqual(['soon', 'later', 'nodue', 'done']);
  });
  it('sorts by creation time', () => {
    expect(visibleTodos(list, { categoryId: 'all', hideDone: true, sort: 'created' }).map((t) => t.title)).toEqual(['nodue', 'later', 'soon']);
  });
  it('filters by category tab', () => {
    expect(visibleTodos(list, { categoryId: 'b', hideDone: false, sort: 'due' }).map((t) => t.title)).toEqual(['nodue']);
  });
  it('due state', () => {
    expect(dueState({ due_at: new Date(NOW - 1000).toISOString(), done: false }, NOW)).toBe('overdue');
    expect(dueState({ due_at: new Date(NOW + 1000).toISOString(), done: false }, NOW)).toBe('soon');
    expect(dueState({ due_at: null, done: false }, NOW)).toBe('none');
  });
});

describe('bookmark logic', () => {
  const bm = (o: Partial<Bookmark>): Bookmark => ({ ...base, id: o.url ?? 'x', category_id: null, url: 'https://a.co', title: null, description: null, thumbnail: null, is_read: false, ...o });
  const list = [
    bm({ url: 'https://react.dev', title: 'React', category_id: 'dev', created_at: '2026-12-03T00:00:00Z' }),
    bm({ url: 'https://news.com', title: '뉴스', is_read: true, created_at: '2026-12-04T00:00:00Z' }),
  ];
  it('filters by tab, unread and search', () => {
    expect(visibleBookmarks(list, { tab: 'unsorted', unreadOnly: false, query: '' }).map((b) => b.title)).toEqual(['뉴스']);
    expect(visibleBookmarks(list, { tab: 'all', unreadOnly: true, query: '' }).map((b) => b.title)).toEqual(['React']);
    expect(visibleBookmarks(list, { tab: 'all', unreadOnly: false, query: 'REACT' }).map((b) => b.title)).toEqual(['React']);
    expect(visibleBookmarks(list, { tab: 'all', unreadOnly: false, query: '' }).map((b) => b.title)).toEqual(['뉴스', 'React']);
  });
});

describe('calendar logic', () => {
  const ev = (o: Partial<CalendarEvent>): CalendarEvent => ({ ...base, id: o.title ?? 'e', google_event_id: null, calendar_id: 'primary', title: 'e', description: null, location: null, all_day: false, start_at: '', end_at: '', synced_at: null, ...o });
  it('builds a 6x7 month grid starting on Sunday', () => {
    const grid = monthGrid(new Date(2026, 11, 15));
    expect(grid).toHaveLength(42);
    expect(grid[0]!.getDay()).toBe(0);
    expect(grid.some((d) => d.getMonth() === 11 && d.getDate() === 1)).toBe(true);
  });
  it('week days are Sun..Sat around the cursor', () => {
    const w = weekDays(new Date(2026, 11, 9));
    expect(w.map((d) => d.getDate())).toEqual([6, 7, 8, 9, 10, 11, 12]);
  });
  it('lists events overlapping a day, all-day first', () => {
    const day = new Date(2026, 11, 5);
    const events = [
      ev({ title: 'late', start_at: new Date(2026, 11, 5, 18).toISOString(), end_at: new Date(2026, 11, 5, 19).toISOString() }),
      // stored like synced rows: 00:00 UTC of the date, end exclusive
      ev({ title: 'allday', all_day: true, start_at: '2026-12-05T00:00:00.000Z', end_at: '2026-12-06T00:00:00.000Z' }),
      ev({ title: 'early', start_at: new Date(2026, 11, 5, 8).toISOString(), end_at: new Date(2026, 11, 5, 9).toISOString() }),
      ev({ title: 'other', start_at: new Date(2026, 11, 6, 8).toISOString(), end_at: new Date(2026, 11, 6, 9).toISOString() }),
      ev({ title: 'overnight', start_at: new Date(2026, 11, 4, 23).toISOString(), end_at: new Date(2026, 11, 5, 1).toISOString() }),
    ];
    expect(eventsOnDay(events, day).map((e) => e.title)).toEqual(['allday', 'overnight', 'early', 'late']);
  });
  it('shifts the cursor by view', () => {
    expect(shiftCursor(new Date(2026, 11, 31), 'month', 1).getMonth()).toBe(0);
    expect(shiftCursor(new Date(2026, 11, 5), 'week', 1).getDate()).toBe(12);
    expect(shiftCursor(new Date(2026, 11, 5), 'day', -1).getDate()).toBe(4);
  });
});

describe('subscription label', () => {
  it('covers each status', () => {
    const s = { user_id: 'u', plan: 'pro', store: 'apple' as const, created_at: '', updated_at: '', expires_at: new Date(NOW + 3 * 86_400_000).toISOString() };
    expect(subscriptionLabel({ ...s, status: 'trial' }, NOW)).toMatchObject({ label: '체험 중', detail: '체험이 3일 남았어요' });
    expect(subscriptionLabel({ ...s, status: 'active' }, NOW).label).toBe('구독 중');
    expect(subscriptionLabel({ ...s, status: 'expired' }, NOW).tone).toBe('danger');
    expect(subscriptionLabel(null).label).toBe('없음');
  });
});

describe('dog avatars (PROF-1)', () => {
  it('ships 11 painted presets with unique ids, both pictures and eye positions', () => {
    expect(DOG_ART).toHaveLength(11);
    expect(new Set(DOG_ART.map((d) => d.id)).size).toBe(11);
    expect(DOG_ART[0]!.id).toBe('dog-01');
    expect(DOG_ART[10]!.id).toBe('dog-11');
    for (const d of DOG_ART) {
      expect(existsSync(join(__dirname, '../../assets/dogs', `${d.id}.webp`))).toBe(true);
      expect(existsSync(join(__dirname, '../../assets/dogs', `${d.id}-base.webp`))).toBe(true);
      expect(d.eyes).not.toBeNull();
      const [l, r] = d.eyes!;
      expect(l.cx).toBeLessThan(r.cx);
      expect(Math.abs(l.cy - r.cy)).toBeLessThan(0.05);
    }
  });
  it('falls back to the default preset for unknown ids', () => {
    expect(dogArtById('nope').id).toBe('dog-01');
  });
});

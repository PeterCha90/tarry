import { screen, userEvent } from '@testing-library/react-native';
import { dictionaries, durationLabel, offsetLabel, remainingLabel } from './i18n.js';
import { displayValue, formatCompact, formatDateKo, formatDateTimeKo, formatRelativeKo, formatTimeKo, weekdayLabels } from './format.js';
import { eventTimeLabel } from './logic.js';
import { event, memoryProvider, renderSurface, root, todo, UUID } from './test-utils/harness.js';

describe('dictionaries', () => {
  it('have the same keys in ko and en', () => {
    expect(Object.keys(dictionaries.en).sort()).toEqual(Object.keys(dictionaries.ko).sort());
  });
  it('en has no Hangul', () => {
    for (const [k, v] of Object.entries(dictionaries.en)) {
      const sample = typeof v === 'function' ? String((v as (...a: never[]) => unknown)(...([1, 2, 3, 4] as never[]))) : String(v);
      expect({ k, sample }).toEqual({ k, sample: sample.replace(/[가-힣]/g, '') });
    }
  });
});

describe('formats', () => {
  const d = new Date(2026, 11, 5, 15, 5);
  const now = new Date(2026, 11, 5, 16, 0);
  it('dates and times', () => {
    expect(formatDateKo(d, now)).toBe('12월 5일 (토)');
    expect(formatDateKo(d, now, 'en')).toBe('Sat, Dec 5');
    expect(formatDateKo(d, new Date(2027, 0, 1), 'en')).toBe('Sat, Dec 5, 2026');
    expect(formatTimeKo(d)).toBe('오후 3:05');
    expect(formatTimeKo(d, 'en')).toBe('3:05 PM');
    expect(formatDateTimeKo(d, now, 'en')).toBe('Sat, Dec 5 3:05 PM');
  });
  it('relative times', () => {
    expect(formatRelativeKo(new Date(now.getTime() - 5 * 60_000), now)).toBe('5분 전');
    expect(formatRelativeKo(new Date(now.getTime() - 5 * 60_000), now, 'en')).toBe('5 min ago');
    expect(formatRelativeKo(new Date(now.getTime() + 3 * 3600_000), now, 'en')).toBe('in 3 hr');
    expect(formatRelativeKo(new Date(2026, 11, 4, 9), now, 'en')).toBe('Yesterday');
    expect(formatRelativeKo(new Date(2026, 11, 6, 20), now, 'en')).toBe('Tomorrow');
  });
  it('compact numbers, booleans, weekdays, durations', () => {
    expect(formatCompact(12000)).toBe('1.2만');
    expect(formatCompact(12000, 'en')).toBe('12K');
    expect(formatCompact(2_500_000, 'en')).toBe('2.5M');
    expect(displayValue(true)).toBe('예');
    expect(displayValue(true, 'en')).toBe('Yes');
    expect(weekdayLabels('en')[0]).toBe('Su');
    expect(weekdayLabels()[0]).toBe('일');
    expect(durationLabel(90, 'en')).toBe('1 hr 30 min');
    expect(offsetLabel(120, 'ko')).toBe('2시간 전');
    expect(offsetLabel(120, 'en')).toBe('2 hr before');
    expect(remainingLabel(3600_000, 'due', 'en')).toBe('Due in 1 hr');
    expect(remainingLabel(3600_000, 'due', 'ko')).toBe('1시간 뒤 마감이에요');
    expect(eventTimeLabel({ all_day: true, start_at: '', end_at: '' }, 'en')).toBe('All day');
    expect(eventTimeLabel({ all_day: true, start_at: '', end_at: '' })).toBe('하루 종일');
  });
});

describe('A2uiSurface language prop', () => {
  it('defaults to Korean', async () => {
    await renderSurface(root('TodoCard', { todoId: UUID(1) }));
    expect(screen.getByText('할 일 정보를 불러올 수 없어요')).toBeOnTheScreen();
  });
  it('localizes data fallbacks', async () => {
    await renderSurface(root('TodoCard', { todoId: UUID(1) }), { language: 'en' });
    expect(screen.getByText("Can't load to-do info")).toBeOnTheScreen();
  });
  it('localizes missing entities', async () => {
    await renderSurface(root('EventCard', { eventId: 'nope' }), { provider: memoryProvider(), language: 'en' });
    expect(screen.getByText("This event was deleted or can't be found")).toBeOnTheScreen();
  });
  it('localizes a todo list and keeps agent text', async () => {
    const p = memoryProvider({ todos: [todo(1, { title: '우유 사기' })] });
    await renderSurface(root('TodoList', { filter: 'all' }), { provider: p, language: 'en' });
    expect(screen.getByText('All to-dos (1)')).toBeOnTheScreen();
    expect(screen.getByText('우유 사기')).toBeOnTheScreen();
  });
  it('localizes event cards', async () => {
    const p = memoryProvider({ events: [event(1, { all_day: true })] });
    await renderSurface(root('EventCard', { eventId: UUID(101) }), { provider: p, language: 'en' });
    expect(screen.getByText(/All day/)).toBeOnTheScreen();
  });
  it('localizes confirm cards and keeps agent text', async () => {
    const h = await renderSurface(
      root('ConfirmAction', { title: '삭제할까요', description: '정말요', confirm: '삭제', cancel: '취소', risk: 'high' }),
      { language: 'en' },
    );
    expect(screen.getByText('High risk')).toBeOnTheScreen();
    await userEvent.press(screen.getByLabelText('삭제'));
    expect(screen.getByText('삭제 (tap again)')).toBeOnTheScreen();
    expect(screen.getByText(/Tap once more to run it/)).toBeOnTheScreen();
    expect(h.calls).toHaveLength(0);
  });
  it('localizes pagination', async () => {
    await renderSurface(root('Pagination', { page: 2, total: 5 }), { language: 'en' });
    expect(screen.getByLabelText('Page 2 of 5')).toBeOnTheScreen();
    expect(screen.getByLabelText('Previous page')).toBeOnTheScreen();
  });
  it('localizes the mini calendar', async () => {
    await renderSurface(root('MiniCalendar', { month: '2026-12' }), { provider: memoryProvider(), language: 'en' });
    expect(screen.getByText('December 2026')).toBeOnTheScreen();
    expect(screen.getByText('Mo')).toBeOnTheScreen();
  });
  it('localizes the surface label', async () => {
    await renderSurface(root('Text', { text: 'hi' }), { language: 'en' });
    expect(screen.getByLabelText('Tarry surface')).toBeOnTheScreen();
  });
});

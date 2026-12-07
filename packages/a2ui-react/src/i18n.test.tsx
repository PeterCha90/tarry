import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { CalendarEvent, Todo } from '@tarry/shared';
import { describe, expect, it } from 'vitest';
import { formatCell } from './components/lists.js';
import { formatDateTime, formatRelative } from './format.js';
import { dictionaries, durationLabel, offsetLabel, remainingLabel } from './i18n.js';
import { createMemoryProvider } from './provider.js';
import { renderComponent, renderSurface, makeStore } from './test/helpers.js';
import { vegaSpecProblem } from './charts/VegaChart.js';

const U = '00000000-0000-4000-8000-000000000000';
const base = { user_id: U, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' };
const todo = (over: Partial<Todo> = {}): Todo => ({ ...base, id: 't1', category_id: null, title: 'Buy milk', due_at: null, done: false, done_at: null, ...over });
const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  ...base,
  id: 'e1',
  google_event_id: null,
  calendar_id: 'primary',
  title: 'Team sync',
  description: null,
  location: null,
  all_day: true,
  start_at: '2026-12-05T00:00:00Z',
  end_at: '2026-12-06T00:00:00Z',
  synced_at: null,
  ...over,
});

describe('dictionaries', () => {
  it('have the same keys in ko and en', () => {
    expect(Object.keys(dictionaries.en).sort()).toEqual(Object.keys(dictionaries.ko).sort());
  });
  it('en has no Hangul', () => {
    for (const [k, v] of Object.entries(dictionaries.en)) {
      const sample = typeof v === 'function' ? String((v as (...a: never[]) => unknown)(...([1, 2] as never[]))) : Array.isArray(v) ? v.join('') : String(v);
      expect(sample, k).not.toMatch(/[가-힣]/);
    }
  });
});

describe('formats', () => {
  const d = new Date('2026-12-05T15:30:00');
  it('formats dates with the language locale', () => {
    expect(formatDateTime(d, 'ko')).toContain('12월');
    expect(formatDateTime(d, 'en')).toMatch(/December 5/);
    expect(formatDateTime(d, 'en')).toMatch(/3:30\s?PM/);
  });
  it('relative time and helpers', () => {
    const now = d.getTime();
    expect(formatRelative(new Date(now + 5000), now, 'ko')).toBe('방금');
    expect(formatRelative(new Date(now + 5000), now, 'en')).toBe('just now');
    expect(formatRelative(new Date(now - 3 * 3600_000), now, 'en')).toBe('3 hours ago');
    expect(durationLabel(90, 'en')).toBe('1 hr 30 min');
    expect(offsetLabel(0, 'en')).toBe('On time');
    expect(offsetLabel(120, 'ko')).toBe('2시간 전');
    expect(remainingLabel(3600_000, 'due', 'en')).toBe('Due in 1 hr');
    expect(remainingLabel(3600_000, 'due', 'ko')).toBe('1시간 뒤 마감이에요');
  });
  it('table cells', () => {
    expect(formatCell(1234567, 'currency', 'ko')).toBe('1,234,567원');
    expect(formatCell(1234567, 'currency', 'en')).toContain('1,234,567');
    expect(formatCell(1234567, 'currency', 'en')).not.toContain('원');
    expect(formatCell(0.5, 'percent')).toBe('0.5%');
  });
  it('vega problems', () => {
    expect(vegaSpecProblem({ data: { url: 'x' } }, 'en')).toMatch(/external/i);
    expect(vegaSpecProblem({ data: { url: 'x' } })).toMatch(/외부/);
  });
});

describe('A2uiSurface language prop', () => {
  it('defaults to Korean', () => {
    renderComponent({ component: 'TodoCard', todoId: 't1' });
    expect(screen.getByRole('note')).toHaveTextContent('불러올 수 없어요');
  });

  it('localizes data fallbacks', () => {
    renderComponent({ component: 'TodoCard', todoId: 't1' }, [], undefined, { language: 'en' });
    expect(screen.getByRole('note')).toHaveTextContent("Can't load to-do data");
  });

  it('localizes unknown component fallbacks and keeps agent text', () => {
    const store = makeStore([{ id: 'root', component: 'Text', text: '안녕하세요' }]);
    renderSurface(store, { language: 'en' });
    expect(screen.getByText('안녕하세요')).toBeInTheDocument();
  });

  it('localizes pagination, table and code labels', async () => {
    renderComponent({ component: 'Pagination', page: 2, total: 5 }, [], undefined, { language: 'en' });
    expect(screen.getByRole('navigation', { name: 'Pagination' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Page 3' })).toBeInTheDocument();
  });

  it('localizes code block labels', async () => {
    renderComponent({ component: 'CodeBlock', code: 'x = 1' }, [], undefined, { language: 'en' });
    expect(screen.getByRole('button', { name: 'Copy code' })).toHaveTextContent('Copy');
    expect(screen.getByText('Code')).toBeInTheDocument();
  });

  it('localizes the todo card and event time', () => {
    const provider = createMemoryProvider({ todos: [todo()], events: [event()] });
    renderComponent({ component: 'TodoCard', todoId: 't1' }, [], undefined, { provider, language: 'en' });
    expect(screen.getByRole('checkbox', { name: 'Buy milk mark done' })).toBeInTheDocument();
  });

  it('localizes all-day events', () => {
    const provider = createMemoryProvider({ events: [event()] });
    renderComponent({ component: 'EventCard', eventId: 'e1' }, [], undefined, { provider, language: 'en' });
    expect(screen.getByText(/All day/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });

  it('localizes confirm cards and keeps agent text', async () => {
    renderComponent(
      { component: 'ConfirmAction', title: '파일 삭제', description: '정말요?', confirm: '삭제', cancel: '취소', risk: 'high' },
      [],
      undefined,
      { language: 'en' },
    );
    expect(screen.getByText('High risk')).toBeInTheDocument();
    expect(screen.getByText('파일 삭제')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '삭제' }));
    expect(screen.getByRole('status')).toHaveTextContent('Approved');
  });

  it('localizes mini calendar', () => {
    renderComponent({ component: 'MiniCalendar', month: '2026-12', highlights: ['2026-12-05'] }, [], undefined, { language: 'en' });
    expect(screen.getByText('December 2026')).toBeInTheDocument();
    expect(screen.getByText('Mo')).toBeInTheDocument();
  });

  it('localizes timestamps', () => {
    renderComponent({ component: 'Timestamp', value: '2026-12-05T15:30:00Z', format: 'datetime' }, [], undefined, { language: 'en' });
    expect(screen.getByText(/December \d+ .*(AM|PM)/)).toBeInTheDocument();
  });
});

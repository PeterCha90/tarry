/** Pure domain logic behind the Tarry cards (filters, ordering, labels). */
import type { Bookmark, CalendarEvent, Todo } from '@tarry/shared';
import { addDays, formatTimeKo, isSameDay, startOfDay } from './format.js';
import { dictionaries, type Language } from './i18n.js';

export type TodoFilter = 'today' | 'overdue' | 'week' | 'all';

function dueDate(todo: Todo): Date | null {
  if (!todo.due_at) return null;
  const d = new Date(todo.due_at);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Order: open todos by due date (no due date last), then finished todos by completion time (newest first).
 * Stable for equal keys.
 */
export function sortTodos(todos: readonly Todo[]): Todo[] {
  const rank = (t: Todo) => {
    const d = dueDate(t);
    return d ? d.getTime() : Number.POSITIVE_INFINITY;
  };
  return todos
    .map((t, i) => ({ t, i }))
    .sort((a, b) => {
      if (a.t.done !== b.t.done) return a.t.done ? 1 : -1;
      if (a.t.done) {
        const da = a.t.done_at ? Date.parse(a.t.done_at) : 0;
        const db = b.t.done_at ? Date.parse(b.t.done_at) : 0;
        return db - da || a.i - b.i;
      }
      const ra = rank(a.t);
      const rb = rank(b.t);
      return ra === rb ? a.i - b.i : ra < rb ? -1 : 1;
    })
    .map((x) => x.t);
}

/**
 * today / overdue / week only list open todos; `all` lists everything.
 * week = from the start of today through the next 7 days.
 */
export function filterTodos(todos: readonly Todo[], filter: TodoFilter, now: Date, limit?: number): Todo[] {
  const today = startOfDay(now);
  const weekEnd = addDays(today, 7);
  const picked = todos.filter((t) => {
    if (filter === 'all') return true;
    if (t.done) return false;
    const d = dueDate(t);
    if (!d) return false;
    if (filter === 'overdue') return d.getTime() < now.getTime();
    if (filter === 'today') return isSameDay(d, now);
    return d >= today && d < weekEnd;
  });
  const sorted = sortTodos(picked);
  return limit ? sorted.slice(0, limit) : sorted;
}

export type DueTone = 'danger' | 'warning' | 'neutral';

export function dueTone(todo: Todo, now: Date): DueTone {
  const d = dueDate(todo);
  if (!d || todo.done) return 'neutral';
  if (d.getTime() < now.getTime()) return 'danger';
  return isSameDay(d, now) ? 'warning' : 'neutral';
}

export function filterBookmarks(list: readonly Bookmark[], unreadOnly: boolean | undefined, limit?: number): Bookmark[] {
  const out = list
    .filter((b) => (unreadOnly ? !b.is_read : true))
    .slice()
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return limit ? out.slice(0, limit) : out;
}

/** Events overlapping the local day [00:00, 24:00), earliest first (all-day first on ties). */
export function eventsOnDay(events: readonly CalendarEvent[], day: Date): CalendarEvent[] {
  const from = startOfDay(day).getTime();
  const to = addDays(startOfDay(day), 1).getTime();
  return events
    .filter((e) => {
      const s = Date.parse(e.start_at);
      const en = Date.parse(e.end_at);
      return s < to && (en > from || s >= from);
    })
    .slice()
    .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at) || (a.all_day === b.all_day ? 0 : a.all_day ? -1 : 1));
}

export function eventTimeLabel(e: Pick<CalendarEvent, 'all_day' | 'start_at' | 'end_at'>, lang: Language = 'ko'): string {
  if (e.all_day) return dictionaries[lang].allDay;
  return `${formatTimeKo(new Date(e.start_at), lang)} – ${formatTimeKo(new Date(e.end_at), lang)}`;
}

/** True when the half-open intervals overlap. */
export function overlaps(a: Pick<CalendarEvent, 'start_at' | 'end_at'>, b: Pick<CalendarEvent, 'start_at' | 'end_at'>): boolean {
  return Date.parse(a.start_at) < Date.parse(b.end_at) && Date.parse(b.start_at) < Date.parse(a.end_at);
}

export const ENGINE_NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', ollama: 'Ollama' } as const;

export function engineName(id: string): string {
  return (ENGINE_NAMES as Record<string, string>)[id] ?? id;
}

import type { Todo } from '@tarry/shared';

export type TodoSort = 'due' | 'created';
export const ALL_TAB = 'all';

export interface TodoView {
  categoryId: string; // ALL_TAB or a category id or 'none'
  sort: TodoSort;
  hideDone: boolean;
}

/** TODO-3, TODO-7: tab filter, optional "hide done", due-date or creation order. */
export function selectTodos(todos: Todo[], view: TodoView): Todo[] {
  let list = todos;
  if (view.categoryId === 'none') list = list.filter((t) => t.category_id === null);
  else if (view.categoryId !== ALL_TAB) list = list.filter((t) => t.category_id === view.categoryId);
  if (view.hideDone) list = list.filter((t) => !t.done);
  const cmp =
    view.sort === 'due'
      ? (a: Todo, b: Todo) => {
          const ad = a.due_at ? Date.parse(a.due_at) : Number.POSITIVE_INFINITY;
          const bd = b.due_at ? Date.parse(b.due_at) : Number.POSITIVE_INFINITY;
          return ad - bd || Date.parse(b.created_at) - Date.parse(a.created_at);
        }
      : (a: Todo, b: Todo) => Date.parse(b.created_at) - Date.parse(a.created_at);
  // Open items first, done items sink to the bottom.
  return [...list].sort((a, b) => Number(a.done) - Number(b.done) || cmp(a, b));
}

export type DueTone = 'danger' | 'warning' | 'neutral';

export function dueTone(todo: Todo, now: Date): DueTone {
  if (!todo.due_at || todo.done) return 'neutral';
  const ms = Date.parse(todo.due_at) - now.getTime();
  if (ms < 0) return 'danger';
  if (ms < 24 * 3_600_000) return 'warning';
  return 'neutral';
}

export function countByCategory(todos: Todo[], hideDone: boolean): Map<string, number> {
  const m = new Map<string, number>();
  const bump = (k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const t of todos) {
    if (hideDone && t.done) continue;
    bump(ALL_TAB);
    bump(t.category_id ?? 'none');
  }
  return m;
}

export const PAGE_SIZE = 8;

export interface Paged<T> {
  items: T[];
  page: number; // zero-based, clamped into range
  pageCount: number; // always >= 1
}

/** Slices one page out of a list; an out-of-range page is clamped (e.g. after deleting the last item of the last page). */
export function paginate<T>(items: T[], page: number, size: number = PAGE_SIZE): Paged<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  const clamped = Math.min(Math.max(0, Number.isFinite(page) ? Math.floor(page) : 0), pageCount - 1);
  return { items: items.slice(clamped * size, (clamped + 1) * size), page: clamped, pageCount };
}

/** First non-blank line of a memo, for the one-line caption on a row. */
export function firstLine(memo: string | null | undefined): string | null {
  const line = memo?.split('\n').find((l) => l.trim() !== '');
  return line ? line.trim() : null;
}

/** Mirrors `TODO_MEMO_MAX` in @tarry/client; kept local so screens and the mock do not import the Supabase client. */
export const TODO_MEMO_MAX = 4000;

/** Same rule as the real client: trimmed, blank becomes null, cut to the limit. */
export function cleanMemo(memo: string | null | undefined): string | null {
  const m = memo?.trim();
  return m ? m.slice(0, TODO_MEMO_MAX) : null;
}

import type { Todo } from '@tarry/shared';

export type TodoSort = 'due' | 'created' | 'manual';

/** Where a task stands in the hand-set order: smaller is higher; a row without a value counts as when it was made. */
export function manualRank(todo: Pick<Todo, 'sort_order' | 'created_at'>): number {
  return todo.sort_order ?? -Date.parse(todo.created_at);
}

export const ALL_TAB = 'all';

/** TODO-3/TODO-7: filter by category tab, hide done, sort by due date or creation. */
export function visibleTodos(todos: Todo[], opts: { categoryId: string; hideDone: boolean; sort: TodoSort }): Todo[] {
  const list = todos.filter((t) => (opts.categoryId === ALL_TAB ? true : t.category_id === opts.categoryId) && (opts.hideDone ? !t.done : true));
  const byCreated = (a: Todo, b: Todo) => Date.parse(b.created_at) - Date.parse(a.created_at);
  const cmp =
    opts.sort === 'created'
      ? byCreated
      : opts.sort === 'manual'
      ? (a: Todo, b: Todo) => manualRank(a) - manualRank(b) || byCreated(a, b)
      : (a: Todo, b: Todo) => {
          // Undated tasks go last; otherwise earliest due first.
          if (a.due_at && b.due_at) return Date.parse(a.due_at) - Date.parse(b.due_at) || byCreated(a, b);
          if (a.due_at) return -1;
          if (b.due_at) return 1;
          return byCreated(a, b);
        };
  // Done tasks sink to the bottom within every sort.
  return [...list].sort((a, b) => Number(a.done) - Number(b.done) || cmp(a, b));
}

export type DueState = 'none' | 'overdue' | 'soon' | 'later';

export function dueState(todo: Pick<Todo, 'due_at' | 'done'>, now: number): DueState {
  if (!todo.due_at) return 'none';
  const ms = Date.parse(todo.due_at) - now;
  if (ms < 0) return todo.done ? 'later' : 'overdue';
  return ms < 24 * 3_600_000 ? 'soon' : 'later';
}

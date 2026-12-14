import type { Todo } from '@tarry/shared';
import { visibleTodos } from './todoLogic';

const mk = (id: string, over: Partial<Todo> = {}): Todo => ({
  id,
  user_id: 'u',
  category_id: null,
  title: id,
  due_at: null,
  memo: null,
  done: false,
  done_at: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...over,
});
const ids = (list: Todo[]) => list.map((x) => x.id);
const manual = (todos: Todo[]) => ids(visibleTodos(todos, { categoryId: 'all', hideDone: false, sort: 'manual' }));

describe('visibleTodos: manual sort', () => {
  it('puts done tasks last and the rest by sort_order, smallest first', () => {
    expect(manual([mk('a', { sort_order: 30 }), mk('d', { sort_order: 1, done: true }), mk('b', { sort_order: 10 }), mk('c', { sort_order: 20 })])).toEqual(['b', 'c', 'a', 'd']);
  });

  it('counts a missing sort_order as minus its creation time, so newer sits higher', () => {
    const old = mk('old', { created_at: '2026-12-01T00:00:00.000Z' });
    const fresh = mk('fresh', { created_at: '2026-12-05T00:00:00.000Z' });
    expect(manual([old, fresh])).toEqual(['fresh', 'old']);
    // and it compares with a stored value on the same scale
    const stored = mk('stored', { sort_order: -Date.parse('2026-12-03T00:00:00.000Z') });
    expect(manual([old, stored, fresh])).toEqual(['fresh', 'stored', 'old']);
  });

  it('breaks ties newest first', () => {
    const a = mk('a', { sort_order: 5, created_at: '2026-12-01T00:00:00.000Z' });
    const b = mk('b', { sort_order: 5, created_at: '2026-12-02T00:00:00.000Z' });
    expect(manual([a, b])).toEqual(['b', 'a']);
  });
});

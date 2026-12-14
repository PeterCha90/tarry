import { QueryClient } from '@tanstack/react-query';
import { qk } from '@tarry/client/react';
import type { Todo } from '@tarry/shared';
import { createTodoReorder } from './todoReorder';

const mk = (id: string, sort_order: number): Todo => ({
  id,
  user_id: 'u',
  category_id: null,
  title: id,
  due_at: null,
  memo: null,
  done: false,
  done_at: null,
  sort_order,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
});
const order = (qc: QueryClient) =>
  [...qc.getQueryData<Todo[]>(qk.todoList)!].sort((a, b) => a.sort_order! - b.sort_order!).map((x) => x.id);

const clients: QueryClient[] = [];
afterEach(() => {
  // a cached query keeps a garbage-collection timer that would hold the test process open
  for (const c of clients.splice(0)) c.clear();
});

function setup(write: (ids: string[]) => Promise<void>) {
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  clients.push(qc);
  qc.setQueryData(qk.todoList, [mk('a', 1), mk('b', 2), mk('c', 3)]);
  const invalidate = jest.spyOn(qc, 'invalidateQueries');
  return { qc, invalidate, reorder: createTodoReorder(qc, write) };
}

describe('createTodoReorder', () => {
  it('shows the new order at once and re-reads once when the write is done', async () => {
    const { qc, invalidate, reorder } = setup(async () => undefined);
    const p = reorder(['b', 'a', 'c']);
    await p;
    expect(order(qc)).toEqual(['b', 'a', 'c']);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it('puts the old data back when the only write fails', async () => {
    const { qc, reorder } = setup(async () => {
      throw new Error('offline');
    });
    await expect(reorder(['b', 'a', 'c'])).rejects.toThrow('offline');
    expect(order(qc)).toEqual(['a', 'b', 'c']);
  });

  it('does not undo a newer drop when an older one fails, and re-reads once at the end', async () => {
    let failFirst!: (e: Error) => void;
    let finishSecond!: () => void;
    let calls = 0;
    const { qc, invalidate, reorder } = setup(
      () =>
        new Promise<void>((resolve, reject) => {
          if (++calls === 1) failFirst = reject;
          else finishSecond = resolve;
        }),
    );
    const first = reorder(['b', 'a', 'c']);
    await new Promise((r) => setTimeout(r, 0));
    const second = reorder(['c', 'b', 'a']);
    await new Promise((r) => setTimeout(r, 0));
    expect(order(qc)).toEqual(['c', 'b', 'a']);
    failFirst(new Error('offline'));
    await expect(first).rejects.toThrow('offline');
    // the first one failed, but the list still shows the second drop and nothing was re-read yet
    expect(order(qc)).toEqual(['c', 'b', 'a']);
    expect(invalidate).not.toHaveBeenCalled();
    finishSecond();
    await second;
    expect(order(qc)).toEqual(['c', 'b', 'a']);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});

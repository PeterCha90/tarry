import type { QueryClient } from '@tanstack/react-query';
import { reorderSlots } from '@tarry/client';
import { qk } from '@tarry/client/react';
import type { Todo } from '@tarry/shared';
import { manualRank } from '@/features/todo/todoLogic';

/**
 * Saves a hand-set to-do order with the list updated at once. Drops can come quickly one after the other, so:
 * the latest drop wins (an older one that fails does not put the old data back over the newer order), and the list
 * is re-read from the server once, when the last write in flight has finished.
 */
export function createTodoReorder(qc: QueryClient, write: (ids: string[]) => Promise<void>) {
  let latest = 0;
  let inflight = 0;
  return async (ids: string[]): Promise<void> => {
    const mine = ++latest;
    inflight++;
    try {
      // a refetch landing now would put the old order back over this one
      await qc.cancelQueries({ queryKey: qk.todoList });
      const before = qc.getQueryData<Todo[]>(qk.todoList);
      if (before) {
        const writes = new Map(reorderSlots(ids, new Map(before.map((x) => [x.id, manualRank(x)]))));
        qc.setQueryData(
          qk.todoList,
          before.map((x) => (writes.has(x.id) ? { ...x, sort_order: writes.get(x.id)! } : x)),
        );
      }
      try {
        await write(ids);
      } catch (e) {
        if (before && mine === latest) qc.setQueryData(qk.todoList, before);
        throw e;
      }
    } finally {
      if (--inflight === 0) await qc.invalidateQueries({ queryKey: qk.todoList });
    }
  };
}

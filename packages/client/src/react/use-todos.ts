import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Todo } from '@tarry/shared';
import type { TarryClient } from '../client.js';
import { selectTodos, type CreateTodoInput, type TodoQuery } from '../todos.js';
import { qk } from './keys.js';
import { useTarryClient } from './provider.js';

/**
 * GUI-10 local action: flips `done` in the list and item caches immediately, saves, and rolls back on failure.
 * Shared by `useToggleTodo` and the renderers' `TarryDataProvider` so both behave the same.
 */
export async function setTodoDoneOptimistic(
  qc: QueryClient,
  client: TarryClient,
  id: string,
  done: boolean,
): Promise<Todo> {
  await qc.cancelQueries({ queryKey: qk.todos });
  const prevList = qc.getQueryData<Todo[]>(qk.todoList);
  const prevItem = qc.getQueryData<Todo | null>(qk.todo(id));
  const doneAt = done ? new Date(client.ctx.now()).toISOString() : null;
  const patch = (t: Todo): Todo => (t.id === id ? { ...t, done, done_at: doneAt } : t);
  if (prevList) qc.setQueryData<Todo[]>(qk.todoList, prevList.map(patch));
  if (prevItem) qc.setQueryData<Todo | null>(qk.todo(id), patch(prevItem));
  try {
    const saved = await client.todos.setDone(id, done);
    if (qc.getQueryData<Todo[]>(qk.todoList)) {
      qc.setQueryData<Todo[]>(qk.todoList, (l) => l?.map((t) => (t.id === id ? saved : t)));
    }
    qc.setQueryData<Todo | null>(qk.todo(id), saved);
    return saved;
  } catch (e) {
    if (prevList) qc.setQueryData(qk.todoList, prevList);
    if (prevItem !== undefined) qc.setQueryData(qk.todo(id), prevItem);
    throw e;
  } finally {
    void qc.invalidateQueries({ queryKey: qk.todos });
  }
}

export function useTodoCategories() {
  const client = useTarryClient();
  return useQuery({ queryKey: qk.todoCategories, queryFn: () => client.todos.listCategories() });
}

/** All todos plus the filtered / sorted view for a tab (TODO-3, TODO-7). */
export function useTodos(query: TodoQuery = {}) {
  const client = useTarryClient();
  const q = useQuery({ queryKey: qk.todoList, queryFn: () => client.todos.list() });
  const { category, hideDone, sort } = query;
  const todos = useMemo(
    () => selectTodos(q.data ?? [], { category, hideDone, sort }),
    [q.data, category, hideDone, sort],
  );
  return { ...q, all: q.data ?? [], todos };
}

export function useTodo(id: string | null | undefined) {
  const client = useTarryClient();
  return useQuery({
    queryKey: qk.todo(id ?? ''),
    queryFn: () => client.todos.get(id as string),
    enabled: !!id,
  });
}

export function useCreateTodo() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTodoInput) => client.todos.create(input),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: qk.todos }), qc.invalidateQueries({ queryKey: qk.reminders })]),
  });
}

export function useUpdateTodo() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; patch: { title?: string; category_id?: string | null; due_at?: string | null } }) =>
      client.todos.update(v.id, v.patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.todos }),
  });
}

/** Optimistic complete / un-complete. `mutate({ id, done })`. */
export function useToggleTodo() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; done: boolean }) => setTodoDoneOptimistic(qc, client, v.id, v.done),
  });
}

export function useDeleteTodo() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => client.todos.delete(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: qk.todos });
      const prev = qc.getQueryData<Todo[]>(qk.todoList);
      if (prev) qc.setQueryData<Todo[]>(qk.todoList, prev.filter((t) => t.id !== id));
      return { prev };
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(qk.todoList, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: qk.todos }),
  });
}

export function useTodoCategoryMutations() {
  const client = useTarryClient();
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: qk.todos });
  return {
    create: useMutation({ mutationFn: (name: string) => client.todos.createCategory(name), onSuccess: done }),
    update: useMutation({
      mutationFn: (v: { id: string; patch: { name?: string; sort_order?: number } }) =>
        client.todos.updateCategory(v.id, v.patch),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: string) => client.todos.deleteCategory(id), onSuccess: done }),
  };
}

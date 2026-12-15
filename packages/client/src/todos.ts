import type { Todo, TodoCategory } from '@tarry/shared';
import { TarryError, unwrap, unwrapVoid } from './errors.js';
import type { ReminderOutcome, ReminderSpec, RemindersApi } from './reminders.js';
import type { ClientContext } from './types.js';
import type { Language } from '@tarry/shared';
import { tr } from './messages.js';

export const ALL_CATEGORY = 'all' as const;
export type TodoCategoryFilter = typeof ALL_CATEGORY | 'uncategorized' | string;
export type TodoSort = 'due' | 'created';

export interface TodoQuery {
  /** `'all'` = the virtual "전체" tab (TODO-3). */
  category?: TodoCategoryFilter;
  /** TODO-7: hide completed. */
  hideDone?: boolean;
  sort?: TodoSort;
}

/**
 * TODO-3 / TODO-7 filter + sort. Pure so every platform (and the optimistic cache) shares it.
 * `due`: soonest due first, no due date last, ties by newest; `created`: newest first.
 */
export function selectTodos(todos: readonly Todo[], q: TodoQuery = {}): Todo[] {
  const category = q.category ?? ALL_CATEGORY;
  let out = todos.filter((t) => {
    if (q.hideDone && t.done) return false;
    if (category === ALL_CATEGORY) return true;
    if (category === 'uncategorized') return t.category_id === null;
    return t.category_id === category;
  });
  const byCreatedDesc = (a: Todo, b: Todo) => Date.parse(b.created_at) - Date.parse(a.created_at);
  if ((q.sort ?? 'created') === 'due') {
    out = out.sort((a, b) => {
      if (a.due_at === null && b.due_at === null) return byCreatedDesc(a, b);
      if (a.due_at === null) return 1;
      if (b.due_at === null) return -1;
      return Date.parse(a.due_at) - Date.parse(b.due_at) || byCreatedDesc(a, b);
    });
  } else {
    out = out.sort(byCreatedDesc);
  }
  return out;
}

export interface CreateTodoInput {
  title: string;
  categoryId?: string | null;
  dueAt?: string | null;
  /** Free-text memo; blank counts as none. */
  memo?: string | null;
  /** Default `'default'`: the user's default offsets (only applies when a due date is given). */
  reminders?: ReminderSpec;
}

export interface CreateTodoResult {
  todo: Todo;
  /** Reminder rows created + NOTI-9 confirmation (null when the todo has no due date). */
  reminders: ReminderOutcome | null;
}

export interface TodosApi {
  listCategories(): Promise<TodoCategory[]>;
  createCategory(name: string): Promise<TodoCategory>;
  updateCategory(id: string, patch: { name?: string; sort_order?: number }): Promise<TodoCategory>;
  /** Stores the order of the categories: `ids` is every category id, first to last. */
  reorderCategories(ids: string[]): Promise<void>;
  /** Todos of the category stay and become uncategorized (FK on delete set null). */
  deleteCategory(id: string): Promise<void>;
  /**
   * Stores a hand-set order: `ids` are tasks as they now appear, first to last. They swap among the places they
   * held before, so tasks not in the list (another category, hidden done ones) keep theirs.
   */
  reorder(ids: string[]): Promise<void>;
  /** All todos of the user; filter/sort with `selectTodos`. */
  list(): Promise<Todo[]>;
  get(id: string): Promise<Todo | null>;
  create(input: CreateTodoInput): Promise<CreateTodoResult>;
  update(id: string, patch: { title?: string; category_id?: string | null; due_at?: string | null; memo?: string | null }): Promise<Todo>;
  /** TODO-1: complete / un-complete (sets `done_at`). */
  setDone(id: string, done: boolean): Promise<Todo>;
  delete(id: string): Promise<void>;
}

export function validateCategoryName(name: string, lang?: Language): string {
  const n = name.trim();
  if (n.length < 1 || n.length > 40) throw new TarryError('validation', tr(lang, 'categoryNameLength'));
  if (n === '전체' || n === 'All') throw new TarryError('validation', tr(lang, 'categoryAllReserved'));
  return n;
}

export const TODO_MEMO_MAX = 4000;

/** Trimmed memo, `null` when blank, cut to what the column accepts. */
export function cleanMemo(memo: string | null | undefined): string | null {
  const m = (memo ?? '').trim();
  return m ? m.slice(0, TODO_MEMO_MAX) : null;
}

export function createTodosApi(ctx: ClientContext, reminders: RemindersApi): TodosApi {
  const { supabase } = ctx;

  return {
    async listCategories() {
      const res = await supabase
        .from('todo_categories')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true });
      return unwrap(res) as unknown as TodoCategory[];
    },

    async createCategory(name) {
      const clean = validateCategoryName(name, ctx.language());
      const userId = await ctx.userId();
      const last = await supabase
        .from('todo_categories')
        .select('sort_order')
        .order('sort_order', { ascending: false })
        .limit(1)
        .maybeSingle();
      const sort = last.data ? (last.data as { sort_order: number }).sort_order + 1 : 0;
      const res = await supabase
        .from('todo_categories')
        .insert({ id: ctx.newId(), user_id: userId, name: clean, sort_order: sort })
        .select('*')
        .single();
      return unwrap(res) as unknown as TodoCategory;
    },

    async updateCategory(id, patch) {
      const body = { ...patch, ...(patch.name !== undefined ? { name: validateCategoryName(patch.name, ctx.language()) } : {}) };
      const res = await supabase.from('todo_categories').update(body).eq('id', id).select('*').single();
      return unwrap(res) as unknown as TodoCategory;
    },

    async reorderCategories(ids) {
      // the position in the list is the order; a category that is not named keeps its number
      const results = await Promise.all(ids.map((id, i) => supabase.from('todo_categories').update({ sort_order: i }).eq('id', id)));
      for (const res of results) unwrapVoid(res);
    },

    async reorder(ids) {
      if (ids.length < 2) return;
      const res = await supabase.from('todos').select('id, sort_order').in('id', ids);
      const rows = unwrap(res) as unknown as { id: string; sort_order: number }[];
      const writes = reorderSlots(ids, new Map(rows.map((r) => [r.id, r.sort_order])));
      const results = await Promise.all(writes.map(([id, sort_order]) => supabase.from('todos').update({ sort_order }).eq('id', id)));
      for (const r of results) unwrapVoid(r);
    },

    async deleteCategory(id) {
      unwrapVoid(await supabase.from('todo_categories').delete().eq('id', id));
    },

    async list() {
      const res = await supabase.from('todos').select('*').order('created_at', { ascending: false });
      return unwrap(res) as unknown as Todo[];
    },

    async get(id) {
      const res = await supabase.from('todos').select('*').eq('id', id).maybeSingle();
      if (res.error) throw new TarryError('unknown', res.error.message, res.error);
      return (res.data as unknown as Todo | null) ?? null;
    },

    async create(input) {
      const title = input.title.trim();
      if (!title) throw new TarryError('validation', tr(ctx.language(), 'todoTitleRequired'));
      const memo = cleanMemo(input.memo);
      const userId = await ctx.userId();
      const res = await supabase
        .from('todos')
        .insert({
          id: ctx.newId(),
          user_id: userId,
          title,
          category_id: input.categoryId ?? null,
          due_at: input.dueAt ?? null,
          // only sent when there is one, so a to-do without a memo never names the column
          ...(memo ? { memo } : {}),
        })
        .select('*')
        .single();
      const todo = unwrap(res) as unknown as Todo;
      if (!todo.due_at) return { todo, reminders: null };
      const outcome = await reminders.createFor(
        { type: 'todo', id: todo.id, targetAt: todo.due_at },
        input.reminders ?? 'default',
      );
      return { todo, reminders: outcome };
    },

    async update(id, patch) {
      const body = {
        ...patch,
        ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
        ...(patch.memo !== undefined ? { memo: cleanMemo(patch.memo) } : {}),
      };
      if (body.title !== undefined && !body.title) throw new TarryError('validation', tr(ctx.language(), 'todoTitleRequired'));
      const res = await supabase.from('todos').update(body).eq('id', id).select('*').single();
      return unwrap(res) as unknown as Todo;
    },

    async setDone(id, done) {
      const res = await supabase
        .from('todos')
        .update({ done, done_at: done ? new Date(ctx.now()).toISOString() : null })
        .eq('id', id)
        .select('*')
        .single();
      return unwrap(res) as unknown as Todo;
    },

    async delete(id) {
      unwrapVoid(await supabase.from('todos').delete().eq('id', id));
    },
  };
}

/**
 * The writes that give `ids` (first to last) the places they already hold, smallest first. Places are made strictly
 * increasing so equal values cannot undo the order; an id with no known place is skipped. Only changed rows are returned.
 */
export function reorderSlots(ids: string[], current: Map<string, number>): [string, number][] {
  const known = ids.filter((id) => current.has(id));
  const slots = known.map((id) => current.get(id)!).sort((a, b) => a - b);
  for (let i = 1; i < slots.length; i++) if (slots[i]! <= slots[i - 1]!) slots[i] = slots[i - 1]! + 1;
  return known.flatMap((id, i) => (current.get(id) === slots[i] ? [] : [[id, slots[i]!] as [string, number]]));
}

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_REMINDERS_PER_ITEM, type Todo } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { MemoField } from '../../components/MemoField';
import { RemindersEditor } from '../../components/RemindersEditor';
import { Badge, Button, ConfirmDialog, EmptyState, Field, IconButton, Input, Modal, PageHeader, Segmented, Select, Switch, Tabs, errMessage, useToast } from '../../components/ui';
import { useCoreStatus, useReminders, useTodos } from '../../data/hooks';
import { useNative } from '../../data/provider';
import { remainingText } from '../../i18n/sharedText';
import { defaultDueDate, defaultDueTime, formatTime, fromLocalInput, relativeDay, toLocalInput } from '../../lib/format';
import { usePersistentFlag } from '../../lib/usePersistentFlag';
import { usePersistentString } from '../../lib/usePersistentString';
import { useTheme } from '../../theme/ThemeProvider';
import { ALL_TAB, PAGE_SIZE, TODO_MEMO_MAX, countByCategory, firstLine, dueTone, paginate, selectTodos, type TodoSort } from './todoLogic';

// the list options the user last picked, remembered on this machine
export const TODO_TAB_KEY = 'tarry.pc.todoTab';
export const TODO_SORT_KEY = 'tarry.pc.todoSort';
export const TODO_HIDE_DONE_KEY = 'tarry.pc.todoHideDone';
const TODO_SORTS: readonly TodoSort[] = ['due', 'created', 'manual'];

export function TodoScreen() {
  const { t } = useTranslation();
  const ai = useCoreStatus().aiEnabled === true;
  const todos = useTodos();
  const reminders = useReminders();
  const toast = useToast();
  const [savedTab, setTab] = usePersistentString<string>(TODO_TAB_KEY, ALL_TAB);
  const [sort, setSort] = usePersistentString<TodoSort>(TODO_SORT_KEY, 'due', TODO_SORTS);
  const [hideDone, setHideDone] = usePersistentFlag(TODO_HIDE_DONE_KEY, false);
  const [quick, setQuick] = useState('');
  const [editing, setEditing] = useState<Todo | 'new' | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const [toDelete, setToDelete] = useState<Todo | null>(null);
  const now = new Date();

  const hasUncategorized = todos.todos.some((x) => x.category_id === null);
  // a remembered category can be gone (deleted, or nothing is uncategorized any more): show All then
  const tabExists = savedTab === 'none' ? hasUncategorized : todos.categories.some((c) => c.id === savedTab);
  const tab = savedTab === ALL_TAB || tabExists ? savedTab : ALL_TAB;
  const counts = useMemo(() => countByCategory(todos.todos, hideDone), [todos.todos, hideDone]);
  const [drag, setDrag] = useState<TodoDrag | null>(null);
  // the order just chosen, shown until the store has it: a drop must not flash the old order for a frame
  const [pending, setPending] = useState<string[] | null>(null);
  const saving = useRef(0);
  const dragStartY = useRef(0);
  const listRef = useRef<HTMLUListElement>(null);
  const focusGrip = useRef<string | null>(null);
  // the drag as the latest pointer event left it: state alone lags a fast flick by a render
  const dragRef = useRef<TodoDrag | null>(null);
  const putDrag = (d: TodoDrag | null) => {
    dragRef.current = d;
    setDrag(d);
  };
  const selected = useMemo(() => selectTodos(todos.todos, { categoryId: tab, sort, hideDone }), [todos.todos, tab, sort, hideDone]);
  const visible = useMemo(() => {
    if (!pending) return selected;
    const at = new Map(pending.map((id, i) => [id, i]));
    const open = selected.filter((x) => !x.done);
    // open tasks come first in every sort, so only they are rearranged
    return [...open.sort((a, b) => (at.get(a.id) ?? pending.length) - (at.get(b.id) ?? pending.length)), ...selected.filter((x) => x.done)];
  }, [selected, pending]);
  // the page resets whenever the tab / sort / hideDone view changes (state is keyed by the view)
  const viewKey = `${tab}|${sort}|${hideDone}`;
  const [pageState, setPageState] = useState({ key: viewKey, page: 0 });
  const paged = paginate(visible, pageState.key === viewKey ? pageState.page : 0);
  const goPage = (page: number) => setPageState({ key: viewKey, page });
  // open tasks lead every page, so the ones that can be dragged are the first `openOnPage` rows
  const openOnPage = paged.items.filter((x) => !x.done).length;

  // a row moved with the keyboard keeps the focus on its grip
  useEffect(() => {
    const id = focusGrip.current;
    if (!id) return;
    focusGrip.current = null;
    listRef.current?.querySelector<HTMLElement>(`[data-grip="${CSS.escape(id)}"]`)?.focus();
  }, [paged.items]);

  // a task completed or deleted elsewhere mid-drag ends the drag
  useEffect(() => {
    if (drag && !paged.items.slice(0, openOnPage).some((x) => x.id === drag.id)) putDrag(null);
  });

  async function reorder(pageIds: string[]) {
    const open = visible.filter((x) => !x.done).map((x) => x.id);
    const start = paged.page * PAGE_SIZE;
    // every open task, in the order shown now: so "My order" keeps exactly what was on screen
    const ids = [...open.slice(0, start), ...pageIds, ...open.slice(start + pageIds.length)];
    const mine = ++saving.current;
    const prevSort = sort;
    setPending(ids);
    if (sort !== 'manual') {
      setPageState({ key: `${tab}|manual|${hideDone}`, page: paged.page });
      setSort('manual');
    }
    try {
      await todos.reorder(ids);
    } catch (e) {
      if (saving.current === mine) {
        if (prevSort !== 'manual') {
          setPageState({ key: `${tab}|${prevSort}|${hideDone}`, page: paged.page });
          setSort(prevSort);
        }
        setPending(null);
      }
      toast.show(errMessage(e), 'danger');
      return;
    }
    if (saving.current === mine) setPending(null);
    focusGrip.current = null;
  }

  function moveTo(from: number, to: number): boolean {
    if (to === from || to < 0 || to >= openOnPage) return false;
    const ids = paged.items.slice(0, openOnPage).map((x) => x.id);
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved!);
    void reorder(ids);
    return true;
  }

  function gripDown(e: PointerEvent<HTMLButtonElement>, index: number, id: string) {
    if (e.button !== 0) return;
    const row = e.currentTarget.closest('li');
    if (!row) return;
    const stride = row.getBoundingClientRect().height;
    if (!(stride > 0)) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragStartY.current = e.clientY;
    putDrag({ id, from: index, to: index, dy: 0, stride });
  }

  function gripMove(e: PointerEvent<HTMLButtonElement>) {
    const y = e.clientY;
    const last = openOnPage - 1;
    const d = dragRef.current;
    if (!d) return;
    const dy = Math.min(Math.max(y - dragStartY.current, -d.from * d.stride), (last - d.from) * d.stride);
    putDrag({ ...d, dy, to: d.from + Math.round(dy / d.stride) });
  }

  function gripUp() {
    const d = dragRef.current;
    putDrag(null);
    if (d) moveTo(d.from, d.to);
  }

  function gripKey(e: KeyboardEvent<HTMLButtonElement>, index: number, id: string) {
    if (!e.altKey) return;
    const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!by) return;
    e.preventDefault();
    if (moveTo(index, index + by)) focusGrip.current = id;
  }

  /** While a row is dragged, the rows it passes step aside by one row. */
  function rowShift(index: number): number {
    if (!drag) return 0;
    if (drag.from < index && index <= drag.to) return -drag.stride;
    if (drag.to <= index && index < drag.from) return drag.stride;
    return 0;
  }

  const tabs = [
    { id: ALL_TAB, label: t('common.all'), count: counts.get(ALL_TAB) ?? 0 },
    ...todos.categories.map((c) => ({ id: c.id, label: c.name, count: counts.get(c.id) ?? 0 })),
    ...(hasUncategorized ? [{ id: 'none', label: t('todo.uncategorized'), count: counts.get('none') ?? 0 }] : []),
  ];

  async function quickAdd(e: FormEvent) {
    e.preventDefault();
    const title = quick.trim();
    if (!title) return;
    const categoryId = tab !== ALL_TAB && tab !== 'none' ? tab : null;
    setQuick('');
    await todos.create({ title, categoryId, dueAt: null });
  }

  async function setCategory(todo: Todo, categoryId: string | null) {
    if (todo.category_id === categoryId) return;
    try {
      await todos.update(todo.id, { category_id: categoryId });
    } catch (e) {
      toast.show(errMessage(e));
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={t('nav.todo')}
        actions={
          <>
            <Button icon="folder" onClick={() => setCatsOpen(true)}>{t('common.categories')}</Button>
            <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>{t('todo.new')}</Button>
          </>
        }
      />

      <div className="toolbar">
        <div className="grow"><Tabs label={t('common.category')} items={tabs} value={tab} onChange={setTab} /></div>
        <Segmented label={t('todo.sort')} value={sort} onChange={setSort} items={[{ id: 'due', label: t('todo.sortDue') }, { id: 'created', label: t('todo.sortCreated') }, { id: 'manual', label: t('todo.sortManual') }]} />
        <label className="row small"><Switch checked={hideDone} onChange={setHideDone} label={t('todo.hideDone')} /> {t('todo.hideDone')}</label>
      </div>

      <div className="page-scroll">
        <div className="paper-stack">
          <span className="paper-tape" aria-hidden="true" />
          <div className="paper-sheet">
            <form className="quick-add" onSubmit={(e) => void quickAdd(e)}>
              <span className="quick-add-mark"><Icon name="plus" size={18} /></span>
              <input aria-label={t('todo.quickAdd')} placeholder={t('todo.quickAddPlaceholder')} value={quick} onChange={(e) => setQuick(e.target.value)} />
            </form>

            {visible.length === 0 ? (
              <div className="paper-empty">
                <EmptyState icon="todo" title={todos.todos.length === 0 ? t('todo.emptyNone') : t('todo.emptyFiltered')} hint={hideDone ? t('todo.emptyHidden') : t(ai ? 'todo.emptyHint' : 'todo.emptyHintNoAi')} />
              </div>
            ) : (
              <ul ref={listRef} className={`todo-list${paged.pageCount > 1 ? ' is-paged' : ''}${drag ? ' sorting' : ''}`}>
                {paged.items.map((item, index) => {
                  const tone = dueTone(item, now);
                  const due = item.due_at ? new Date(item.due_at) : null;
                  const memoLine = firstLine(item.memo);
                  const rem = reminders.all.filter((r) => r.target_type === 'todo' && r.target_id === item.id).length;
                  const dragging = drag?.id === item.id;
                  const shift = dragging ? drag.dy : rowShift(index);
                  return (
                    <li key={item.id} className={`todo${item.done ? ' todo-done' : ''}${dragging ? ' dragging' : ''}`} style={shift ? { transform: `translateY(${shift}px)` } : undefined}>
                      {item.done ? (
                        <span className="todo-grip-gap" aria-hidden="true" />
                      ) : (
                        <button
                          type="button"
                          className="todo-grip"
                          data-grip={item.id}
                          aria-label={t('todo.reorder', { title: item.title })}
                          title={t('todo.reorderHint')}
                          onPointerDown={(e) => gripDown(e, index, item.id)}
                          onPointerMove={gripMove}
                          onPointerUp={gripUp}
                          onPointerCancel={() => putDrag(null)}
                          onLostPointerCapture={() => putDrag(null)}
                          onKeyDown={(e) => gripKey(e, index, item.id)}
                        >
                          <Icon name="grip" size={16} strokeWidth={2.8} />
                        </button>
                      )}
                      <button type="button" role="checkbox" aria-checked={item.done} aria-label={t('todo.complete', { title: item.title })} className={`check${item.done ? ' check-on' : ''}`} onClick={() => void todos.setDone(item.id, !item.done)}>
                        {item.done && <Icon name="check" size={14} strokeWidth={3} />}
                      </button>
                      <button type="button" className="todo-main" onClick={() => setEditing(item)}>
                        <span className="todo-text">
                          <span className="todo-title">{item.title}</span>
                          {memoLine && <span className="todo-memo">{memoLine}</span>}
                        </span>
                        <span className="todo-meta">
                          {due && <Badge tone={tone} icon="clock">{relativeDay(due, now)} {formatTime(due)}</Badge>}
                          {rem > 0 && <Badge icon="bell">{rem}</Badge>}
                        </span>
                      </button>
                      {todos.categories.length > 0 && (
                        // a native select so the category is one click away, without opening the editor
                        <span className={`todo-cat${item.category_id ? '' : ' is-empty'}`}>
                          <select aria-label={t('todo.categoryOf', { title: item.title })} value={item.category_id ?? ''} onChange={(e) => void setCategory(item, e.target.value || null)}>
                            <option value="">{t('todo.uncategorized')}</option>
                            {todos.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                          <Icon name="chevron-down" size={12} />
                        </span>
                      )}
                      <IconButton className="todo-trash" icon="trash" label={t('todo.deleteNamed', { title: item.title })} onClick={() => setToDelete(item)} />
                    </li>
                  );
                })}
              </ul>
            )}

            {paged.pageCount > 1 && (
              <nav className="paper-pager" aria-label={t('todo.pages')}>
                <IconButton icon="chevron-left" label={t('todo.pagePrev')} size={16} disabled={paged.page === 0} onClick={() => goPage(paged.page - 1)} />
                <span className="paper-pager-count" aria-live="polite">{paged.page + 1} / {paged.pageCount}</span>
                <IconButton icon="chevron-right" label={t('todo.pageNext')} size={16} disabled={paged.page >= paged.pageCount - 1} onClick={() => goPage(paged.page + 1)} />
              </nav>
            )}
          </div>
        </div>
      </div>

      {editing && (
        <TodoEditor
          key={editing === 'new' ? 'new' : editing.id}
          todo={editing === 'new' ? null : editing}
          defaultCategory={tab !== ALL_TAB && tab !== 'none' ? tab : null}
          onClose={() => setEditing(null)}
          onNotice={(text) => toast.show(text)}
        />
      )}
      <CategoryManager open={catsOpen} onClose={() => setCatsOpen(false)} />
      <ConfirmDialog
        open={!!toDelete}
        title={t('todo.deleteTitle')}
        message={toDelete ? t('todo.deleteBody', { title: toDelete.title }) : ''}
        confirmLabel={t('common.delete')}
        onClose={() => setToDelete(null)}
        onConfirm={async () => { if (toDelete) await todos.remove(toDelete.id); }}
      />
    </div>
  );
}

function TodoEditor({ todo, defaultCategory, onClose, onNotice }: { todo: Todo | null; defaultCategory: string | null; onClose: () => void; onNotice: (text: string) => void }) {
  const { t, i18n } = useTranslation();
  const { theme } = useTheme();
  const native = useNative();
  const todos = useTodos();
  const rem = useReminders('todo', todo?.id);
  const [title, setTitle] = useState(todo?.title ?? '');
  const [categoryId, setCategoryId] = useState<string>(todo?.category_id ?? defaultCategory ?? '');
  // the due moment is edited as two fields, a date and a time; it only counts once both are filled
  const [dueDate, setDueDate] = useState(() => toLocalInput(todo?.due_at).slice(0, 10));
  const [dueTime, setDueTime] = useState(() => toLocalInput(todo?.due_at).slice(11));
  const [dueError, setDueError] = useState(false);
  const [offsets, setOffsets] = useState<number[]>(() => (todo ? rem.reminders.map((r) => r.offset_min) : [...rem.defaults.offsets_min]));
  const [memo, setMemo] = useState(todo?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dueIso = dueDate && dueTime ? fromLocalInput(`${dueDate}T${dueTime}`) : null;
  const dueHalf = (dueDate === '') !== (dueTime === '');

  // picking one half fills in the other, so a single pick is enough to set a due moment
  function pickDate(v: string) {
    setDueDate(v);
    if (v && !dueTime) setDueTime(defaultDueTime());
  }
  function pickTime(v: string) {
    setDueTime(v);
    if (v && !dueDate) setDueDate(defaultDueDate(v));
  }

  async function save() {
    if (!title.trim()) return setError(t('todo.titleRequired'));
    // a half-filled due would be saved as "no due" without a word: stop instead
    if (dueHalf) return setDueError(true);
    setBusy(true);
    setError(null);
    try {
      if (todo) {
        // an untouched memo is left out, so editing a title never rewrites it
        await todos.update(todo.id, { title: title.trim(), category_id: categoryId || null, due_at: dueIso, ...(memo.trim() !== (todo.memo ?? '') ? { memo } : {}) });
        await rem.setForTarget('todo', todo.id, dueIso ? offsets : []);
      } else {
        const r = await todos.create({ title: title.trim(), categoryId: categoryId || null, dueAt: dueIso, ...(memo.trim() ? { memo } : {}), reminderOffsets: dueIso ? offsets : [] });
        if (r.remainingText && dueIso) onNotice(t('todo.pastSkippedNotice', { remaining: remainingText(Date.parse(dueIso) - Date.now(), 'due') }));
      }
      onClose();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={todo ? t('todo.edit') : t('todo.new')}
      onClose={onClose}
      width={520}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>{todo ? t('common.save') : t('common.add')}</Button>
        </>
      }
    >
      <Field label={t('todo.title')} htmlFor="todo-title" error={error}>
        <Input id="todo-title" autoFocus value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder={t('todo.titlePlaceholder')} />
      </Field>
      <Field label={t('common.category')} htmlFor="todo-cat">
        <Select id="todo-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">{t('todo.uncategorized')}</option>
          {todos.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </Field>
      <div className="grid-2">
        <Field label={t('todo.dueDate')} htmlFor="todo-due-date" error={dueError && dueHalf && !dueDate ? t('todo.dueIncomplete') : null}>
          <Input id="todo-due-date" type="date" value={dueDate} onChange={(e) => pickDate(e.target.value)} />
        </Field>
        <Field label={t('todo.dueTime')} htmlFor="todo-due-time" error={dueError && dueHalf && !dueTime ? t('todo.dueIncomplete') : null}>
          <div className="due-time">
            <Input id="todo-due-time" type="time" value={dueTime} onChange={(e) => pickTime(e.target.value)} />
            {dueDate || dueTime ? <IconButton icon="x" label={t('todo.dueClear')} onClick={() => { setDueDate(''); setDueTime(''); }} /> : null}
          </div>
        </Field>
      </div>
      <Field label={t('todo.memo')} htmlFor="todo-memo">
        <MemoField id="todo-memo" label={t('todo.memo')} value={memo} maxLength={TODO_MEMO_MAX} onChange={setMemo} placeholder={t('common.optional')} theme={theme} language={i18n.language === 'en' ? 'en' : 'ko'} onOpenUrl={(url) => void native.openExternal(url)} />
      </Field>
      {dueIso ? (
        <RemindersEditor offsets={offsets} onChange={setOffsets} targetAt={dueIso} max={MAX_REMINDERS_PER_ITEM} />
      ) : (
        <p className="muted small">{t('todo.dueHint')}.</p>
      )}
    </Modal>
  );
}

/** A row being dragged by its grip: where it started, where it would land, and how far the pointer has moved. */
interface CategoryDrag {
  id: string;
  from: number;
  to: number;
  dy: number;
  /** one row plus the gap under it, in px */
  stride: number;
}

/** A row being dragged by its grip: where it started, where it would land, and how far the pointer has moved. */
interface TodoDrag {
  id: string;
  from: number;
  to: number;
  dy: number;
  /** one row, in px */
  stride: number;
}

function CategoryManager({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const todos = useTodos();
  const [name, setName] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState<CategoryDrag | null>(null);
  // the order just chosen, shown until the store has it: a drop must not flash the old order for a frame
  const [order, setOrder] = useState<string[] | null>(null);
  const saving = useRef(0);
  const dragStartY = useRef(0);
  const listRef = useRef<HTMLUListElement>(null);
  const focusGrip = useRef<string | null>(null);

  const cats = useMemo(() => {
    if (!order) return todos.categories;
    const at = new Map(order.map((id, i) => [id, i]));
    return [...todos.categories].sort((a, b) => (at.get(a.id) ?? order.length) - (at.get(b.id) ?? order.length));
  }, [todos.categories, order]);

  // a row moved with the keyboard keeps the focus on its grip
  useEffect(() => {
    const id = focusGrip.current;
    if (!id) return;
    focusGrip.current = null;
    listRef.current?.querySelector<HTMLElement>(`[data-grip="${CSS.escape(id)}"]`)?.focus();
  }, [cats]);

  async function reorder(ids: string[]) {
    const mine = ++saving.current;
    setOrder(ids);
    setError(null);
    try {
      await todos.reorderCategories(ids);
    } catch (e) {
      setError(errMessage(e));
    } finally {
      if (saving.current === mine) setOrder(null);
    }
  }

  function moveTo(from: number, to: number) {
    if (to === from || to < 0 || to >= cats.length) return;
    const ids = cats.map((c) => c.id);
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved!);
    void reorder(ids);
  }

  function gripDown(e: PointerEvent<HTMLButtonElement>, index: number, id: string) {
    if (e.button !== 0) return;
    const row = e.currentTarget.closest('li');
    const list = listRef.current;
    if (!row || !list) return;
    const stride = row.getBoundingClientRect().height + (parseFloat(getComputedStyle(list).rowGap) || 0);
    if (!(stride > 0)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartY.current = e.clientY;
    setDrag({ id, from: index, to: index, dy: 0, stride });
  }

  function gripMove(e: PointerEvent<HTMLButtonElement>) {
    const y = e.clientY;
    const last = cats.length - 1;
    setDrag((d) => {
      if (!d) return d;
      const dy = Math.min(Math.max(y - dragStartY.current, -d.from * d.stride), (last - d.from) * d.stride);
      return { ...d, dy, to: d.from + Math.round(dy / d.stride) };
    });
  }

  function gripUp() {
    const d = drag;
    setDrag(null);
    if (d) moveTo(d.from, d.to);
  }

  function gripKey(e: KeyboardEvent<HTMLButtonElement>, index: number, id: string) {
    const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!by) return;
    e.preventDefault();
    focusGrip.current = id;
    moveTo(index, index + by);
  }

  /** While a row is dragged, the rows it passes step aside by one row. */
  function rowShift(index: number): number {
    if (!drag) return 0;
    if (drag.from < index && index <= drag.to) return -drag.stride;
    if (drag.to <= index && index < drag.from) return drag.stride;
    return 0;
  }

  async function add() {
    const n = name.trim();
    if (!n) return;
    if (todos.categories.some((c) => c.name === n)) return setError(t('categories.duplicate'));
    setError(null);
    await todos.createCategory(n);
    setName('');
  }

  return (
    <Modal open={open} title={t('categories.manage')} onClose={onClose} width={440}>
      <div className="row">
        <Input aria-label={t('categories.newName')} placeholder={t('categories.new')} value={name} maxLength={20} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add(); }} />
        <Button icon="plus" onClick={() => void add()} disabled={!name.trim()}>{t('common.add')}</Button>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <ul ref={listRef} className={drag ? 'cat-list sorting' : 'cat-list'}>
        {cats.map((c, i) => {
          const dragging = drag?.id === c.id;
          const shift = dragging ? drag.dy : rowShift(i);
          return (
            <li key={c.id} className={dragging ? 'cat-row dragging' : 'cat-row'} style={shift ? { transform: `translateY(${shift}px)` } : undefined}>
              {editId === c.id ? (
                <>
                  <Input aria-label={t('categories.editName')} value={editName} autoFocus onChange={(e) => setEditName(e.target.value)} />
                  <Button size="sm" variant="primary" onClick={async () => { if (editName.trim()) await todos.renameCategory(c.id, editName); setEditId(null); }}>{t('common.save')}</Button>
                </>
              ) : (
                <>
                  {cats.length > 1 && (
                    <button
                      type="button"
                      className="cat-grip"
                      data-grip={c.id}
                      aria-label={t('categories.reorder', { name: c.name })}
                      title={t('categories.reorderHint')}
                      onPointerDown={(e) => gripDown(e, i, c.id)}
                      onPointerMove={gripMove}
                      onPointerUp={gripUp}
                      onPointerCancel={() => setDrag(null)}
                      onKeyDown={(e) => gripKey(e, i, c.id)}
                    >
                      <Icon name="grip" size={18} strokeWidth={2.8} />
                    </button>
                  )}
                  <span className="grow">{c.name}</span>
                  <IconButton icon="edit" label={t('categories.rename', { name: c.name })} onClick={() => { setEditId(c.id); setEditName(c.name); }} />
                  <IconButton icon="trash" label={t('categories.deleteNamed', { name: c.name })} onClick={() => void todos.removeCategory(c.id)} />
                </>
              )}
            </li>
          );
        })}
        {cats.length === 0 && <li className="muted small">{t('categories.none')}</li>}
      </ul>
      <p className="field-hint">{t('todo.categoryDeleteHint')}</p>
    </Modal>
  );
}

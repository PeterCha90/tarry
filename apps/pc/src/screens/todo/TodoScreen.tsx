import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_REMINDERS_PER_ITEM, type Todo } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { RemindersEditor } from '../../components/RemindersEditor';
import { Badge, Button, ConfirmDialog, EmptyState, Field, IconButton, Input, Modal, PageHeader, Segmented, Select, Switch, Tabs, Textarea, errMessage, useToast } from '../../components/ui';
import { useReminders, useTodos } from '../../data/hooks';
import { remainingText } from '../../i18n/sharedText';
import { formatDate, formatTime, fromLocalInput, relativeDay, toLocalInput } from '../../lib/format';
import { usePersistentFlag } from '../../lib/usePersistentFlag';
import { usePersistentString } from '../../lib/usePersistentString';
import { ALL_TAB, TODO_MEMO_MAX, countByCategory, firstLine, dueTone, paginate, selectTodos, type TodoSort } from './todoLogic';

// the list options the user last picked, remembered on this machine
export const TODO_TAB_KEY = 'tarry.pc.todoTab';
export const TODO_SORT_KEY = 'tarry.pc.todoSort';
export const TODO_HIDE_DONE_KEY = 'tarry.pc.todoHideDone';
const TODO_SORTS: readonly TodoSort[] = ['due', 'created'];

export function TodoScreen() {
  const { t } = useTranslation();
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
  const visible = useMemo(() => selectTodos(todos.todos, { categoryId: tab, sort, hideDone }), [todos.todos, tab, sort, hideDone]);
  // the page resets whenever the tab / sort / hideDone view changes (state is keyed by the view)
  const viewKey = `${tab}|${sort}|${hideDone}`;
  const [pageState, setPageState] = useState({ key: viewKey, page: 0 });
  const paged = paginate(visible, pageState.key === viewKey ? pageState.page : 0);
  const goPage = (page: number) => setPageState({ key: viewKey, page });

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
        <Segmented label={t('todo.sort')} value={sort} onChange={setSort} items={[{ id: 'due', label: t('todo.sortDue') }, { id: 'created', label: t('todo.sortCreated') }]} />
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
                <EmptyState icon="todo" title={todos.todos.length === 0 ? t('todo.emptyNone') : t('todo.emptyFiltered')} hint={hideDone ? t('todo.emptyHidden') : t('todo.emptyHint')} />
              </div>
            ) : (
              <ul className={`todo-list${paged.pageCount > 1 ? ' is-paged' : ''}`}>
                {paged.items.map((item) => {
                  const tone = dueTone(item, now);
                  const due = item.due_at ? new Date(item.due_at) : null;
                  const memoLine = firstLine(item.memo);
                  const rem = reminders.all.filter((r) => r.target_type === 'todo' && r.target_id === item.id).length;
                  return (
                    <li key={item.id} className={`todo${item.done ? ' todo-done' : ''}`}>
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
  const { t } = useTranslation();
  const todos = useTodos();
  const rem = useReminders('todo', todo?.id);
  const [title, setTitle] = useState(todo?.title ?? '');
  const [categoryId, setCategoryId] = useState<string>(todo?.category_id ?? defaultCategory ?? '');
  const [due, setDue] = useState(toLocalInput(todo?.due_at));
  const [offsets, setOffsets] = useState<number[]>(() => (todo ? rem.reminders.map((r) => r.offset_min) : [...rem.defaults.offsets_min]));
  const [memo, setMemo] = useState(todo?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dueIso = fromLocalInput(due);

  async function save() {
    if (!title.trim()) return setError(t('todo.titleRequired'));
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
      <div className="grid-2">
        <Field label={t('common.category')} htmlFor="todo-cat">
          <Select id="todo-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">{t('todo.uncategorized')}</option>
            {todos.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label={t('todo.dueLabel')} htmlFor="todo-due">
          <Input id="todo-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
      </div>
      <Field label={t('todo.memo')} htmlFor="todo-memo">
        <Textarea id="todo-memo" value={memo} maxLength={TODO_MEMO_MAX} onChange={(e) => setMemo(e.target.value)} placeholder={t('common.optional')} />
      </Field>
      {dueIso ? (
        <RemindersEditor offsets={offsets} onChange={setOffsets} targetAt={dueIso} max={MAX_REMINDERS_PER_ITEM} />
      ) : (
        <p className="muted small">{t('todo.dueHint')}{due === '' ? '' : ` (${formatDate(new Date(due))})`}.</p>
      )}
    </Modal>
  );
}

function CategoryManager({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const todos = useTodos();
  const [name, setName] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [error, setError] = useState<string | null>(null);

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
      <ul className="cat-list">
        {todos.categories.map((c) => (
          <li key={c.id} className="cat-row">
            {editId === c.id ? (
              <>
                <Input aria-label={t('categories.editName')} value={editName} autoFocus onChange={(e) => setEditName(e.target.value)} />
                <Button size="sm" variant="primary" onClick={async () => { if (editName.trim()) await todos.renameCategory(c.id, editName); setEditId(null); }}>{t('common.save')}</Button>
              </>
            ) : (
              <>
                <span className="grow">{c.name}</span>
                <IconButton icon="edit" label={t('categories.rename', { name: c.name })} onClick={() => { setEditId(c.id); setEditName(c.name); }} />
                <IconButton icon="trash" label={t('categories.deleteNamed', { name: c.name })} onClick={() => void todos.removeCategory(c.id)} />
              </>
            )}
          </li>
        ))}
        {todos.categories.length === 0 && <li className="muted small">{t('categories.none')}</li>}
      </ul>
      <p className="field-hint">{t('todo.categoryDeleteHint')}</p>
    </Modal>
  );
}

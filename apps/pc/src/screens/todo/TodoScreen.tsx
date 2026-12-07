import { useMemo, useState, type FormEvent } from 'react';
import { MAX_REMINDERS_PER_ITEM, type Todo } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { RemindersEditor } from '../../components/RemindersEditor';
import { Badge, Button, ConfirmDialog, EmptyState, Field, IconButton, Input, Modal, PageHeader, Segmented, Select, Switch, Tabs, errMessage, useToast } from '../../components/ui';
import { useReminders, useTodos } from '../../data/hooks';
import { formatDateKo, formatTime, fromLocalInput, relativeDay, toLocalInput } from '../../lib/format';
import { ALL_TAB, countByCategory, dueTone, paginate, selectTodos, type TodoSort } from './todoLogic';

export function TodoScreen() {
  const todos = useTodos();
  const reminders = useReminders();
  const toast = useToast();
  const [tab, setTab] = useState<string>(ALL_TAB);
  const [sort, setSort] = useState<TodoSort>('due');
  const [hideDone, setHideDone] = useState(false);
  const [quick, setQuick] = useState('');
  const [editing, setEditing] = useState<Todo | 'new' | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const [toDelete, setToDelete] = useState<Todo | null>(null);
  const now = new Date();

  const counts = useMemo(() => countByCategory(todos.todos, hideDone), [todos.todos, hideDone]);
  const visible = useMemo(() => selectTodos(todos.todos, { categoryId: tab, sort, hideDone }), [todos.todos, tab, sort, hideDone]);
  // the page resets whenever the tab / sort / hideDone view changes (state is keyed by the view)
  const viewKey = `${tab}|${sort}|${hideDone}`;
  const [pageState, setPageState] = useState({ key: viewKey, page: 0 });
  const paged = paginate(visible, pageState.key === viewKey ? pageState.page : 0);
  const goPage = (page: number) => setPageState({ key: viewKey, page });
  const hasUncategorized = todos.todos.some((t) => t.category_id === null);

  const tabs = [
    { id: ALL_TAB, label: '전체', count: counts.get(ALL_TAB) ?? 0 },
    ...todos.categories.map((c) => ({ id: c.id, label: c.name, count: counts.get(c.id) ?? 0 })),
    ...(hasUncategorized ? [{ id: 'none', label: '분류 없음', count: counts.get('none') ?? 0 }] : []),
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
        title="Todo"
        actions={
          <>
            <Button icon="folder" onClick={() => setCatsOpen(true)}>카테고리</Button>
            <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>새 할 일</Button>
          </>
        }
      />

      <div className="toolbar">
        <div className="grow"><Tabs label="카테고리" items={tabs} value={tab} onChange={setTab} /></div>
        <Segmented label="정렬" value={sort} onChange={setSort} items={[{ id: 'due', label: '마감일순' }, { id: 'created', label: '생성순' }]} />
        <label className="row small"><Switch checked={hideDone} onChange={setHideDone} label="완료 숨기기" /> 완료 숨기기</label>
      </div>

      <div className="page-scroll">
        <div className="paper-stack">
          <span className="paper-tape" aria-hidden="true" />
          <svg className="paper-clip" viewBox="0 0 22 56" width="22" height="56" aria-hidden="true" focusable="false">
            <path d="M7 40V12a4 4 0 0 1 8 0v32a7.5 7.5 0 0 1-15 0V14" transform="translate(3 2)" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div className="paper-sheet">
            <form className="quick-add" onSubmit={(e) => void quickAdd(e)}>
              <span className="quick-add-mark"><Icon name="plus" size={18} /></span>
              <input aria-label="할 일 빠르게 추가" placeholder="할 일을 입력하고 Enter" value={quick} onChange={(e) => setQuick(e.target.value)} />
            </form>

            {visible.length === 0 ? (
              <div className="paper-empty">
                <EmptyState icon="todo" title={todos.todos.length === 0 ? '아직 할 일이 없어요' : '보여줄 할 일이 없어요'} hint={hideDone ? '완료한 항목은 숨겨져 있어요.' : '위 입력창이나 채팅으로 할 일을 추가해 보세요.'} />
              </div>
            ) : (
              <ul className={`todo-list${paged.pageCount > 1 ? ' is-paged' : ''}`}>
                {paged.items.map((t) => {
                  const tone = dueTone(t, now);
                  const due = t.due_at ? new Date(t.due_at) : null;
                  const rem = reminders.all.filter((r) => r.target_type === 'todo' && r.target_id === t.id).length;
                  return (
                    <li key={t.id} className={`todo${t.done ? ' todo-done' : ''}`}>
                      <button type="button" role="checkbox" aria-checked={t.done} aria-label={`${t.title} 완료`} className={`check${t.done ? ' check-on' : ''}`} onClick={() => void todos.setDone(t.id, !t.done)}>
                        {t.done && <Icon name="check" size={14} strokeWidth={3} />}
                      </button>
                      <button type="button" className="todo-main" onClick={() => setEditing(t)}>
                        <span className="todo-title">{t.title}</span>
                        <span className="todo-meta">
                          {due && <Badge tone={tone} icon="clock">{relativeDay(due, now)} {formatTime(due)}</Badge>}
                          {rem > 0 && <Badge icon="bell">{rem}</Badge>}
                        </span>
                      </button>
                      {todos.categories.length > 0 && (
                        // a native select so the category is one click away, without opening the editor
                        <span className={`todo-cat${t.category_id ? '' : ' is-empty'}`}>
                          <select aria-label={`${t.title} 카테고리`} value={t.category_id ?? ''} onChange={(e) => void setCategory(t, e.target.value || null)}>
                            <option value="">분류 없음</option>
                            {todos.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                          <Icon name="chevron-down" size={12} />
                        </span>
                      )}
                      <IconButton className="todo-trash" icon="trash" label={`${t.title} 삭제`} onClick={() => setToDelete(t)} />
                    </li>
                  );
                })}
              </ul>
            )}

            {paged.pageCount > 1 && (
              <nav className="paper-pager" aria-label="페이지">
                <IconButton icon="chevron-left" label="이전 페이지" size={16} disabled={paged.page === 0} onClick={() => goPage(paged.page - 1)} />
                <span className="paper-pager-count" aria-live="polite">{paged.page + 1} / {paged.pageCount}</span>
                <IconButton icon="chevron-right" label="다음 페이지" size={16} disabled={paged.page >= paged.pageCount - 1} onClick={() => goPage(paged.page + 1)} />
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
        title="할 일을 삭제할까요?"
        message={toDelete ? `'${toDelete.title}'을(를) 삭제해요.` : ''}
        confirmLabel="삭제"
        onClose={() => setToDelete(null)}
        onConfirm={async () => { if (toDelete) await todos.remove(toDelete.id); }}
      />
    </div>
  );
}

function TodoEditor({ todo, defaultCategory, onClose, onNotice }: { todo: Todo | null; defaultCategory: string | null; onClose: () => void; onNotice: (t: string) => void }) {
  const todos = useTodos();
  const rem = useReminders('todo', todo?.id);
  const [title, setTitle] = useState(todo?.title ?? '');
  const [categoryId, setCategoryId] = useState<string>(todo?.category_id ?? defaultCategory ?? '');
  const [due, setDue] = useState(toLocalInput(todo?.due_at));
  const [offsets, setOffsets] = useState<number[]>(() => (todo ? rem.reminders.map((r) => r.offset_min) : [...rem.defaults.offsets_min]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dueIso = fromLocalInput(due);

  async function save() {
    if (!title.trim()) return setError('제목을 입력해 주세요');
    setBusy(true);
    setError(null);
    try {
      if (todo) {
        await todos.update(todo.id, { title: title.trim(), category_id: categoryId || null, due_at: dueIso });
        await rem.setForTarget('todo', todo.id, dueIso ? offsets : []);
      } else {
        const r = await todos.create({ title: title.trim(), categoryId: categoryId || null, dueAt: dueIso, reminderOffsets: dueIso ? offsets : [] });
        if (r.remainingText) onNotice(`${r.remainingText}. 이미 지난 알림은 건너뛰었어요`);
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
      title={todo ? '할 일 수정' : '새 할 일'}
      onClose={onClose}
      width={520}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>취소</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>{todo ? '저장' : '추가'}</Button>
        </>
      }
    >
      <Field label="제목" htmlFor="todo-title" error={error}>
        <Input id="todo-title" autoFocus value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="무엇을 해야 하나요?" />
      </Field>
      <div className="grid-2">
        <Field label="카테고리" htmlFor="todo-cat">
          <Select id="todo-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">분류 없음</option>
            {todos.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="마감일 (시간 포함)" htmlFor="todo-due">
          <Input id="todo-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
      </div>
      {dueIso ? (
        <RemindersEditor offsets={offsets} onChange={setOffsets} targetAt={dueIso} max={MAX_REMINDERS_PER_ITEM} />
      ) : (
        <p className="muted small">마감일을 정하면 알림을 설정할 수 있어요{due === '' ? '' : ` (${formatDateKo(new Date(due))})`}.</p>
      )}
    </Modal>
  );
}

function CategoryManager({ open, onClose }: { open: boolean; onClose: () => void }) {
  const todos = useTodos();
  const [name, setName] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function add() {
    const n = name.trim();
    if (!n) return;
    if (todos.categories.some((c) => c.name === n)) return setError('같은 이름의 카테고리가 있어요');
    setError(null);
    await todos.createCategory(n);
    setName('');
  }

  return (
    <Modal open={open} title="카테고리 관리" onClose={onClose} width={440}>
      <div className="row">
        <Input aria-label="새 카테고리 이름" placeholder="새 카테고리" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add(); }} />
        <Button icon="plus" onClick={() => void add()} disabled={!name.trim()}>추가</Button>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <ul className="cat-list">
        {todos.categories.map((c) => (
          <li key={c.id} className="cat-row">
            {editId === c.id ? (
              <>
                <Input aria-label="카테고리 이름 수정" value={editName} autoFocus onChange={(e) => setEditName(e.target.value)} />
                <Button size="sm" variant="primary" onClick={async () => { if (editName.trim()) await todos.renameCategory(c.id, editName); setEditId(null); }}>저장</Button>
              </>
            ) : (
              <>
                <span className="grow">{c.name}</span>
                <IconButton icon="edit" label={`${c.name} 이름 바꾸기`} onClick={() => { setEditId(c.id); setEditName(c.name); }} />
                <IconButton icon="trash" label={`${c.name} 삭제`} onClick={() => void todos.removeCategory(c.id)} />
              </>
            )}
          </li>
        ))}
        {todos.categories.length === 0 && <li className="muted small">카테고리가 없어요</li>}
      </ul>
      <p className="field-hint">카테고리를 지워도 할 일은 '분류 없음'으로 남아요.</p>
    </Modal>
  );
}

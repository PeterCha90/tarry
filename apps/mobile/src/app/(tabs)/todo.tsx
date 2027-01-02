import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { FlatList, GestureHandlerRootView, type NativeGesture } from 'react-native-gesture-handler';
import { router, useLocalSearchParams } from 'expo-router';
import type { Todo } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useCoreStatus, useTodos } from '@/data/hooks';
import { useTheme } from '@/theme';
import { useDogClearance } from '@/state/app';
import { sans } from '@/theme/fonts';
import { AppText, Chip, EmptyState, Icon, IconButton, PressableScale, Screen, ScreenHeader } from '@/ui/primitives';
import { Dropdown } from '@/ui/Dropdown';
import { CategoryManagerSheet } from '@/ui/CategoryManagerSheet';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { PAPER_MARGIN_X, PAPER_ROW, TodoRow } from '@/features/todo/TodoRow';
import { ALL_TAB, visibleTodos, type TodoSort } from '@/features/todo/todoLogic';
import { SortableStack } from '@/ui/sortable';
import { useListPrefs } from '@/features/listPrefs';
import { planMessage } from '@/lib/planMessage';
import { haptic } from '@/native/haptics';

export default function TodoTab() {
  const t = useTheme();
  const dogClearance = useDogClearance();
  const tr = useTr();
  const toast = useToast();
  const { highlight } = useLocalSearchParams<{ highlight?: string }>();
  const todos = useTodos();
  const ai = useCoreStatus().aiEnabled === true;
  // category, sort and hide-done are remembered on this device (see listPrefs)
  const [prefs, setPrefs] = useListPrefs();
  const { todoCategory: tab, todoSort: sort, todoHideDone: hideDone } = prefs;
  const [draft, setDraft] = useState('');
  const [manage, setManage] = useState(false);
  // the todo whose category is being picked; kept after close so the sheet does not flicker while it slides out
  const [picking, setPicking] = useState<Todo | null>(null);
  const [pickOpen, setPickOpen] = useState(false);
  // the clock the rows judge due dates by: it moves once a minute, so a row does not redraw on every render
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const activeTab = tab === ALL_TAB || todos.categories.some((c) => c.id === tab) ? tab : ALL_TAB;
  const list = useMemo(() => visibleTodos(todos.todos, { categoryId: activeTab, hideDone, sort }), [todos.todos, activeTab, hideDone, sort]);
  // not-done tasks come first in every sort, and they are the ones that can be dragged
  const open = useMemo(() => list.filter((x) => !x.done), [list]);
  const doneList = useMemo(() => list.filter((x) => x.done), [list]);
  const [dragging, setDragging] = useState(false);
  // the list's own scroll gesture: a grip's pan goes first, so the list cannot start scrolling under a drag
  const [scrollGesture, setScrollGesture] = useState<NativeGesture | null>(null);
  // what the handlers below need, read when they run, so they can stay the same function between renders
  const live = useRef({ open, sort, setPrefs, todos, toast, tr });
  live.current = { open, sort, setPrefs, todos, toast, tr };
  const reorderSeq = useRef(0);
  const reordering = useRef(0);
  const sortBeforeDrops = useRef<TodoSort>(sort);
  const categoryName = (id: string | null) => todos.categories.find((c) => c.id === id)?.name ?? null;

  const quickAdd = async () => {
    const title = draft.trim();
    if (!title) return;
    setDraft('');
    const res = await todos.createTodo({ title, categoryId: activeTab === ALL_TAB ? null : activeTab, dueAt: null });
    if (res.ok) {
      haptic.light();
      toast.show({ message: planMessage(tr('todo.added'), res.value.plan), tone: 'success' });
    } else toast.show({ message: res.error, tone: 'danger' });
  };

  const openPicker = useCallback((todo: Todo) => {
    setPicking(todo);
    setPickOpen(true);
  }, []);

  const pickCategory = async (categoryId: string | null) => {
    setPickOpen(false);
    if (!picking || picking.category_id === categoryId) return;
    const res = await todos.updateTodo(picking.id, { categoryId });
    if (!res.ok) toast.show({ message: res.error, tone: 'danger' });
  };

  /**
   * The ids as the user left them: the list shows it at once, and goes back with a toast if it could not be saved.
   * Drops can follow each other quickly: only the latest one may roll anything back.
   */
  const reorder = useCallback(async (ids: string[]) => {
    const { sort: current, setPrefs: setPref, todos: port, toast: toasts } = live.current;
    const mine = ++reorderSeq.current;
    if (reordering.current === 0) sortBeforeDrops.current = current;
    reordering.current++;
    const res = port.reorderTodos(ids);
    // the list keeps showing what was arranged, whatever sort it had
    if (current !== 'manual') void setPref({ todoSort: 'manual' });
    const done = await res;
    reordering.current--;
    if (done.ok || mine !== reorderSeq.current) return;
    if (sortBeforeDrops.current !== 'manual') void live.current.setPrefs({ todoSort: sortBeforeDrops.current });
    toasts.show({ message: done.error, tone: 'danger' });
  }, []);

  /** One place up or down without a drag: what the grip offers to VoiceOver and TalkBack (and a long way). */
  const step = useCallback(
    (id: string, by: -1 | 1) => {
      const ids = live.current.open.map((x) => x.id);
      const index = ids.indexOf(id);
      const to = index + by;
      if (index < 0 || to < 0 || to >= ids.length) return;
      [ids[index], ids[to]] = [ids[to]!, ids[index]!];
      void reorder(ids);
    },
    [reorder],
  );
  const onToggle = useCallback((x: Todo) => void live.current.todos.setDone(x.id, !x.done), []);
  const onOpen = useCallback((x: Todo) => router.push({ pathname: '/todo-edit', params: { id: x.id } }), []);
  const onDelete = useCallback(async (todo: Todo) => {
    const { todos: port, toast: toasts, tr: t2 } = live.current;
    await port.deleteTodo(todo.id);
    toasts.show({ message: t2('todo.deleted', { title: todo.title }), actionLabel: t2('todo.undo'), onAction: () => void port.restoreTodo(todo) });
  }, []);

  const sortLabel = { due: tr('todo.sortDue'), created: tr('todo.sortCreated'), manual: tr('todo.sortManual') }[sort];
  const nextSort: TodoSort = sort === 'due' ? 'created' : sort === 'created' ? 'manual' : 'due';

  const hasCategories = todos.categories.length > 0;
  const renderRow = (item: Todo, grip?: ReactNode, index = -1) => (
    <TodoRow
      todo={item}
      now={now}
      categoryName={categoryName(item.category_id)}
      onPickCategory={hasCategories ? openPicker : undefined}
      highlighted={item.id === highlight}
      onToggle={onToggle}
      onDelete={onDelete}
      onOpen={onOpen}
      grip={grip}
      onStep={step}
      first={index === 0}
      last={index === open.length - 1}
    />
  );

  return (
    <Screen testID="todo-screen">
      <ScreenHeader
        title="Todo"
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm }}>
            <Dropdown
              testID="category-filter"
              label={tr('todo.categoryFilter')}
              value={activeTab}
              onChange={(key) => void setPrefs({ todoCategory: key })}
              options={[{ key: ALL_TAB, label: tr('common.all') }, ...todos.categories.map((c) => ({ key: c.id, label: c.name }))]}
              action={{ label: tr('todo.manageCategories'), icon: 'options-outline', onPress: () => setManage(true), testID: 'manage-categories' }}
            />
            <IconButton name="add" label={tr('todo.addDetailed')} tone="primary" testID="add-todo" onPress={() => router.push({ pathname: '/todo-edit', params: activeTab !== ALL_TAB ? { categoryId: activeTab } : {} })} />
          </View>
        }
      />
      <View style={{ flexDirection: 'row', gap: t.spacing.sm, paddingHorizontal: t.spacing.lg, alignItems: 'center' }}>
        <Chip label={sortLabel} icon="swap-vertical" onPress={() => void setPrefs({ todoSort: nextSort })} testID="sort-toggle" />
        <Chip label={tr('todo.hideDone')} icon={hideDone ? 'eye-off' : 'eye-outline'} selected={hideDone} onPress={() => void setPrefs({ todoHideDone: !hideDone })} testID="hide-done" />
      </View>

      <FlatList
        testID="todo-list"
        data={doneList}
        scrollEnabled={!dragging}
        onGestureUpdate_CAN_CAUSE_INFINITE_RERENDER={(g) => setScrollGesture((prev) => (prev?.handlerTag === g.handlerTag ? prev : g))}
        keyExtractor={(x) => x.id}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingTop: 20, paddingBottom: t.spacing.xxxl + dogClearance }}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <>
          <View
            style={{
              marginHorizontal: t.spacing.lg,
              backgroundColor: t.paper.bg,
              borderTopLeftRadius: 3,
              borderTopRightRadius: 3,
              shadowColor: t.paper.shadow,
              shadowOpacity: t.paper.shadowOpacity,
              shadowRadius: 14,
              shadowOffset: { width: 0, height: 6 },
              elevation: 3,
            }}
          >
            <View pointerEvents="none" style={{ position: 'absolute', zIndex: 2, top: -13, left: '50%', marginLeft: -50, width: 100, height: 26, backgroundColor: t.paper.tape, transform: [{ rotate: '-3deg' }] }} />
            <View style={[paperStyles.row, { borderBottomColor: t.paper.rule }]}>
              <MarginLine color={t.paper.margin} />
              <View style={paperStyles.markCell}>
                <Icon name="add" size={22} color={t.colors.textMuted} />
              </View>
              <TextInput
                testID="quick-add-input"
                accessibilityLabel={tr('todo.quickAdd')}
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={quickAdd}
                returnKeyType="done"
                blurOnSubmit={false}
                placeholder={tr('todo.quickPlaceholder')}
                placeholderTextColor={t.colors.textMuted}
                selectionColor={t.colors.primary}
                style={{ flex: 1, minWidth: 0, height: PAPER_ROW - 1, paddingLeft: 14, paddingRight: 8, color: t.paper.text, fontFamily: sans.regular, fontSize: t.type.body.fontSize }}
              />
              {draft.trim() ? (
                <PressableScale accessibilityRole="button" accessibilityLabel={tr('common.add')} onPress={quickAdd} haptics style={{ paddingHorizontal: 14, height: PAPER_ROW - 1, justifyContent: 'center' }}>
                  <AppText tone="primary" weight="bold">
                    {tr('common.add')}
                  </AppText>
                </PressableScale>
              ) : null}
            </View>
          </View>
          {open.length > 0 ? (
            <View style={[paperStyles.sheetBody, { backgroundColor: t.paper.bg }]}>
              {/* its own root: the page may sit in a navigator that does not hand gestures down */}
              <GestureHandlerRootView>
                <SortableStack
                  items={open}
                  dragTestID={(id) => `todo-drag-${id}`}
                  rowTestID={(id) => `todo-slot-${id}`}
                  fallbackHeight={PAPER_ROW}
                  onDrop={(ids) => void reorder(ids)}
                  onDragging={setDragging}
                  scrollGesture={scrollGesture}
                  renderItem={(item, grip, i) => renderRow(item, grip, i)}
                />
              </GestureHandlerRootView>
            </View>
          ) : null}
          </>
        }
        ListEmptyComponent={
          list.length > 0 ? undefined : <View style={[paperStyles.sheetBody, { backgroundColor: t.paper.bg, minHeight: PAPER_ROW * 4 }]}>
            <MarginLine color={t.paper.margin} />
            <View style={{ paddingLeft: PAPER_MARGIN_X, justifyContent: 'center', minHeight: PAPER_ROW * 4 }}>
              <EmptyState
                icon={todos.todos.length === 0 ? 'sparkles-outline' : 'checkmark-done-outline'}
                title={todos.todos.length === 0 ? tr('todo.emptyTitle') : tr('todo.filteredTitle')}
                description={todos.todos.length === 0 ? tr(ai ? 'todo.emptyDesc' : 'todo.emptyDescNoAi') : tr('todo.filteredDesc')}
              />
            </View>
          </View>
        }
        ListFooterComponent={
          // blank ruled lines so a short list still looks like a full sheet of paper
          <View style={[paperStyles.sheetBody, { backgroundColor: t.paper.bg, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 }]}>
            {Array.from({ length: list.length === 0 ? 0 : Math.max(0, 5 - list.length) }, (_, i) => (
              <View key={i} style={[paperStyles.row, { borderBottomColor: t.paper.rule }]}>
                <MarginLine color={t.paper.margin} />
              </View>
            ))}
            {list.length === 0 ? <View style={{ height: 6 }} /> : <View style={{ height: 6 }}><MarginLine color={t.paper.margin} /></View>}
          </View>
        }
        renderItem={({ item }) => <View style={[paperStyles.sheetBody, { backgroundColor: t.paper.bg }]}>{renderRow(item)}</View>}
      />

      <Sheet visible={pickOpen} onClose={() => setPickOpen(false)} title={tr('todo.pickCategory')} testID="todo-category-sheet">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm, paddingBottom: t.spacing.lg }}>
          <Chip label={tr('todo.uncategorized')} selected={picking?.category_id === null} onPress={() => void pickCategory(null)} testID="todo-cat-none" />
          {todos.categories.map((c) => (
            <Chip key={c.id} label={c.name} selected={picking?.category_id === c.id} onPress={() => void pickCategory(c.id)} testID={`todo-cat-${c.name}`} />
          ))}
        </View>
      </Sheet>

      <CategoryManagerSheet
        visible={manage}
        onClose={() => setManage(false)}
        title={tr('todo.manageCategories')}
        categories={todos.categories}
        onCreate={todos.createCategory}
        onRename={todos.renameCategory}
        onReorder={todos.reorderCategories}
        onDelete={todos.deleteCategory}
      />
    </Screen>
  );
}

function MarginLine({ color }: { color: string }) {
  return <View pointerEvents="none" style={[paperStyles.margin, { backgroundColor: color }]} />;
}

const paperStyles = StyleSheet.create({
  sheetBody: { marginHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', height: PAPER_ROW, borderBottomWidth: 1 },
  markCell: { width: PAPER_MARGIN_X, alignItems: 'center', justifyContent: 'center' },
  margin: { position: 'absolute', top: 0, bottom: 0, left: PAPER_MARGIN_X, width: 1.5 },
});

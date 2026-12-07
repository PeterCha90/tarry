import { useCallback, useMemo, useState } from 'react';
import { FlatList, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import type { Todo } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useTodos } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Chip, EmptyState, Icon, IconButton, PressableScale, Screen, ScreenHeader } from '@/ui/primitives';
import { ChipTabs } from '@/ui/ChipTabs';
import { CategoryManagerSheet } from '@/ui/CategoryManagerSheet';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { TodoRow } from '@/features/todo/TodoRow';
import { ALL_TAB, visibleTodos, type TodoSort } from '@/features/todo/todoLogic';
import { planMessage } from '@/lib/planMessage';
import { haptic } from '@/native/haptics';

export default function TodoTab() {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const { highlight } = useLocalSearchParams<{ highlight?: string }>();
  const todos = useTodos();
  const [tab, setTab] = useState<string>(ALL_TAB);
  const [sort, setSort] = useState<TodoSort>('due');
  const [hideDone, setHideDone] = useState(false);
  const [draft, setDraft] = useState('');
  const [manage, setManage] = useState(false);
  // the todo whose category is being picked; kept after close so the sheet does not flicker while it slides out
  const [picking, setPicking] = useState<Todo | null>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const now = Date.now();

  const activeTab = tab === ALL_TAB || todos.categories.some((c) => c.id === tab) ? tab : ALL_TAB;
  const list = useMemo(() => visibleTodos(todos.todos, { categoryId: activeTab, hideDone, sort }), [todos.todos, activeTab, hideDone, sort]);
  const categoryName = (id: string | null) => todos.categories.find((c) => c.id === id)?.name ?? null;
  const openCount = todos.todos.filter((x) => !x.done).length;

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

  const onDelete = async (todo: Todo) => {
    await todos.deleteTodo(todo.id);
    toast.show({ message: tr('todo.deleted', { title: todo.title }), actionLabel: tr('todo.undo'), onAction: () => void todos.restoreTodo(todo) });
  };

  return (
    <Screen testID="todo-screen">
      <ScreenHeader
        title="Todo"
        subtitle={openCount === 0 ? tr('todo.allDone') : tr('todo.remaining', { count: openCount })}
        right={<IconButton name="add" label={tr('todo.addDetailed')} tone="primary" testID="add-todo" onPress={() => router.push({ pathname: '/todo-edit', params: activeTab !== ALL_TAB ? { categoryId: activeTab } : {} })} />}
      />
      <ChipTabs
        testID="category-tabs"
        active={activeTab}
        onChange={setTab}
        tabs={[{ key: ALL_TAB, label: tr('common.all') }, ...todos.categories.map((c) => ({ key: c.id, label: c.name }))]}
        trailing={<IconButton name="options-outline" label={tr('todo.manageCategories')} onPress={() => setManage(true)} testID="manage-categories" size={20} />}
      />
      <View style={{ flexDirection: 'row', gap: t.spacing.sm, paddingHorizontal: t.spacing.lg, paddingTop: t.spacing.md, alignItems: 'center' }}>
        <Chip label={sort === 'due' ? tr('todo.sortDue') : tr('todo.sortCreated')} icon="swap-vertical" onPress={() => setSort((s) => (s === 'due' ? 'created' : 'due'))} testID="sort-toggle" />
        <Chip label={tr('todo.hideDone')} icon={hideDone ? 'eye-off' : 'eye-outline'} selected={hideDone} onPress={() => setHideDone((v) => !v)} testID="hide-done" />
      </View>

      <View style={{ margin: t.spacing.lg, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: t.colors.surface, borderColor: t.colors.border, borderWidth: 1, borderRadius: t.radius.lg, paddingHorizontal: 14 }}>
        <Icon name="add-circle-outline" size={22} color={t.colors.primary} />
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
          style={{ flex: 1, paddingVertical: 14, color: t.colors.text, fontSize: t.type.body.fontSize }}
        />
        {draft.trim() ? (
          <PressableScale accessibilityRole="button" accessibilityLabel={tr('common.add')} onPress={quickAdd} haptics>
            <AppText tone="primary" weight="bold">
              {tr('common.add')}
            </AppText>
          </PressableScale>
        ) : null}
      </View>

      <FlatList
        testID="todo-list"
        data={list}
        keyExtractor={(x) => x.id}
        contentContainerStyle={{ gap: t.spacing.sm, paddingBottom: t.spacing.xxxl }}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <EmptyState
            icon={todos.todos.length === 0 ? 'sparkles-outline' : 'checkmark-done-outline'}
            title={todos.todos.length === 0 ? tr('todo.emptyTitle') : tr('todo.filteredTitle')}
            description={todos.todos.length === 0 ? tr('todo.emptyDesc') : tr('todo.filteredDesc')}
          />
        }
        renderItem={({ item }) => (
          <TodoRow
            todo={item}
            now={now}
            categoryName={categoryName(item.category_id)}
            onPickCategory={todos.categories.length > 0 ? openPicker : undefined}
            highlighted={item.id === highlight}
            onToggle={(x) => void todos.setDone(x.id, !x.done)}
            onDelete={onDelete}
            onOpen={(x) => router.push({ pathname: '/todo-edit', params: { id: x.id } })}
          />
        )}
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
        onDelete={todos.deleteCategory}
      />
    </Screen>
  );
}

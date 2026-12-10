import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, TextInput, View, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { haptic } from '@/native/haptics';
import { useTr } from '@/i18n';
import type { Result } from '@/data/ports';
import { useTheme } from '@/theme';
import { sans } from '@/theme/fonts';
import { AppText, Button, Icon, IconButton, TextField } from './primitives';
import { Sheet } from './Sheet';
import { useToast } from './Toast';

export interface CategoryLike {
  id: string;
  name: string;
}

/** Add / rename / (optionally) reorder and delete categories (TODO-2, BM-4). */
export function CategoryManagerSheet({
  visible,
  onClose,
  title,
  categories,
  onCreate,
  onRename,
  onReorder,
  onDelete,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  categories: CategoryLike[];
  onCreate: (name: string) => Promise<Result<unknown>>;
  onRename: (id: string, name: string) => Promise<Result>;
  /** Given: each row gets a grip at its left edge to drag it up or down. Called with every id in the new order. */
  onReorder?: (ids: string[]) => Promise<Result>;
  onDelete?: (id: string) => Promise<Result>;
}) {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    const res = await onCreate(name);
    if (!res.ok) return setError(res.error);
    setName('');
    setError(null);
  };

  const sortable = !!onReorder && categories.length > 1;
  const gap = t.spacing.sm;
  // Rows sit at "slot x stride" by a transform, not by their place in the tree: a drag only rewrites the slot of each
  // id on the UI thread, so nothing waits for React and a drop cannot flash the old order.
  const [rowHeight, setRowHeight] = useState(0);
  const slots = useSharedValue<Record<string, number>>({});
  const stride = useSharedValue(0);
  const activeId = useSharedValue<string | null>(null);
  const settlingId = useSharedValue<string | null>(null);
  const dragTop = useSharedValue(0);
  // false until the rows stand in their slots: they are put there at once, and only later moves are animated
  const settled = useSharedValue(false);

  const idsKey = categories.map((c) => c.id).join('|');
  const latest = useRef({ categories, onReorder });
  latest.current = { categories, onReorder };

  const syncSlots = useCallback(() => {
    slots.value = Object.fromEntries(latest.current.categories.map((c, i) => [c.id, i]));
  }, [slots]);
  useEffect(() => {
    // a row in the hand owns the order until it is dropped; its drop then sends the whole order
    if (activeId.value === null) syncSlots();
  }, [idsKey, activeId, syncSlots]);
  useEffect(() => {
    settled.value = false;
    stride.value = rowHeight > 0 ? rowHeight + gap : 0;
    if (rowHeight <= 0) return;
    const id = setTimeout(() => {
      settled.value = true;
    }, 120);
    return () => clearTimeout(id);
  }, [rowHeight, gap, stride, settled]);

  const reorder = useCallback(
    async (ids: string[]) => {
      const now = latest.current;
      if (!now.onReorder || ids.join('|') === now.categories.map((c) => c.id).join('|')) return;
      const res = await now.onReorder(ids);
      if (res.ok) return;
      syncSlots();
      toast.show({ message: res.error, tone: 'danger' });
    },
    [syncSlots, toast],
  );

  /** One step up or down without a drag: what the grip offers to VoiceOver and TalkBack. */
  const step = (index: number, by: -1 | 1) => {
    const to = index + by;
    if (to < 0 || to >= categories.length) return;
    const ids = categories.map((c) => c.id);
    [ids[index], ids[to]] = [ids[to]!, ids[index]!];
    void reorder(ids);
  };

  const confirmDelete = (c: CategoryLike) => {
    Alert.alert(tr('categories.deleteTitle', { name: c.name }), tr('categories.deleteBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('common.delete'),
        style: 'destructive',
        onPress: async () => {
          const res = await onDelete?.(c.id);
          if (res && !res.ok) toast.show({ message: res.error, tone: 'danger' });
        },
      },
    ]);
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={title} testID="category-sheet">
      <View style={{ gap: t.spacing.sm, paddingBottom: t.spacing.lg }}>
        {sortable ? (
          // its own root: a sheet is a Modal, and on Android gestures inside a Modal need one
          <GestureHandlerRootView>
            {/* until a row has been measured the rows stay in the flow; after that the list keeps the same height */}
            <View style={rowHeight > 0 ? { height: categories.length * (rowHeight + gap) - gap } : { gap }}>
              {categories.map((c, i) => (
                <SortableRow
                  key={c.id}
                  id={c.id}
                  index={i}
                  count={categories.length}
                  placed={rowHeight > 0}
                  onHeight={setRowHeight}
                  slots={slots}
                  stride={stride}
                  activeId={activeId}
                  settlingId={settlingId}
                  dragTop={dragTop}
                  settled={settled}
                  onDrop={reorder}
                >
                  {(grip) => (
                    <RenameRow
                      category={c}
                      onRename={onRename}
                      onDelete={onDelete ? () => confirmDelete(c) : undefined}
                      grip={grip}
                      onStep={(by) => step(i, by)}
                      first={i === 0}
                      last={i === categories.length - 1}
                    />
                  )}
                </SortableRow>
              ))}
            </View>
          </GestureHandlerRootView>
        ) : (
          categories.map((c) => <RenameRow key={c.id} category={c} onRename={onRename} onDelete={onDelete ? () => confirmDelete(c) : undefined} />)
        )}
        <View style={{ flexDirection: 'row', gap: t.spacing.sm, alignItems: 'flex-start', marginTop: t.spacing.sm }}>
          <TextField containerStyle={{ flex: 1 }} value={name} onChangeText={setName} placeholder={tr('categories.newName')} returnKeyType="done" onSubmitEditing={create} error={error} testID="new-category-input" />
          <Button label={tr('common.add')} onPress={create} fullWidth={false} disabled={!name.trim()} testID="add-category" style={{ minHeight: 50 }} />
        </View>
      </View>
    </Sheet>
  );
}

const SHIFT_MS = 160;

function tick(): void {
  haptic.tap();
}

/**
 * One draggable row. The pan lives on the grip only, so the name field and the buttons keep their own touches.
 * While it is held the row follows the finger and the rows it passes step aside; letting go slides it into its slot.
 */
function SortableRow({
  id,
  index,
  count,
  placed,
  onHeight,
  slots,
  stride,
  activeId,
  settlingId,
  dragTop,
  settled,
  onDrop,
  children,
}: {
  id: string;
  index: number;
  count: number;
  /** true once the row height is known: the row is then placed by its slot instead of by the flow */
  placed: boolean;
  onHeight: (height: number) => void;
  slots: SharedValue<Record<string, number>>;
  stride: SharedValue<number>;
  activeId: SharedValue<string | null>;
  settlingId: SharedValue<string | null>;
  dragTop: SharedValue<number>;
  settled: SharedValue<boolean>;
  onDrop: (ids: string[]) => void;
  children: (grip: ReactNode) => ReactNode;
}) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const startTop = useSharedValue(0);

  const pan = usePanGesture({
    testID: `category-drag-${id}`,
    minDistance: 1, // the grip is only for dragging: the row follows the finger from the first point
    onBegin: () => {
      const slot = slots.value[id];
      if (stride.value <= 0 || !settled.value || activeId.value !== null || slot === undefined) return;
      startTop.value = slot * stride.value;
      dragTop.value = startTop.value;
      activeId.value = id;
    },
    onUpdate: (e) => {
      if (activeId.value !== id) return;
      const last = count - 1;
      const top = Math.min(Math.max(startTop.value + e.translationY, 0), last * stride.value);
      dragTop.value = top;
      const now = slots.value;
      const from = now[id];
      const to = Math.min(Math.max(Math.round(top / stride.value), 0), last);
      if (from === undefined || to === from) return;
      const next: Record<string, number> = {};
      for (const key in now) {
        const slot = now[key]!;
        if (key === id) next[key] = to;
        else if (from < to && slot > from && slot <= to) next[key] = slot - 1;
        else if (from > to && slot >= to && slot < from) next[key] = slot + 1;
        else next[key] = slot;
      }
      slots.value = next;
      scheduleOnRN(tick); // one per row passed
    },
    onFinalize: () => {
      if (activeId.value !== id) return;
      activeId.value = null;
      settlingId.value = id; // stays above its neighbours while it slides home
      const now = slots.value;
      const ids: string[] = [];
      for (const key in now) ids[now[key]!] = key;
      scheduleOnRN(onDrop, ids);
    },
  });

  const style = useAnimatedStyle(() => {
    const held = activeId.value === id;
    const ms = reduced || !settled.value ? 0 : SHIFT_MS;
    const home = (slots.value[id] ?? index) * stride.value;
    return {
      zIndex: held ? 3 : settlingId.value === id ? 2 : 0,
      shadowOpacity: held ? 0.16 : 0,
      transform: [{ translateY: held ? dragTop.value : withTiming(home, { duration: ms }) }, { scale: withTiming(held && !reduced ? 1.02 : 1, { duration: ms }) }],
    };
  });

  const grip = (
    <GestureDetector gesture={pan}>
      {/* the row's own left padding belongs to the grip: a bigger target without a wider row */}
      <View style={{ width: 40, marginLeft: -12, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' }}>
        <GripDots color={t.colors.textMuted} />
      </View>
    </GestureDetector>
  );

  return (
    <Animated.View
      testID={`category-row-${id}`}
      onLayout={index === 0 ? (e) => onHeight(Math.round(e.nativeEvent.layout.height)) : undefined}
      style={[placed ? { position: 'absolute', top: 0, left: 0, right: 0 } : null, { shadowColor: '#000', shadowRadius: 10, shadowOffset: { width: 0, height: 4 } }, style]}
    >
      {children(grip)}
    </Animated.View>
  );
}

/** Six dots in two columns: the usual sign for "drag me". */
function GripDots({ color }: { color: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      {[0, 1].map((col) => (
        <View key={col} style={{ gap: 4 }}>
          {[0, 1, 2].map((row) => (
            <View key={row} style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: color }} />
          ))}
        </View>
      ))}
    </View>
  );
}

function RenameRow({
  category,
  onRename,
  onDelete,
  grip,
  onStep,
  first = false,
  last = false,
}: {
  category: CategoryLike;
  onRename: (id: string, name: string) => Promise<Result>;
  onDelete?: () => void;
  /** The drag handle of a sortable row; it takes the place of the folder icon. */
  grip?: ReactNode;
  onStep?: (by: -1 | 1) => void;
  first?: boolean;
  last?: boolean;
}) {
  const t = useTheme();
  const tr = useTr();
  const [value, setValue] = useState(category.name);
  // a screen reader cannot drag: the grip offers "move up" and "move down" as actions instead
  const actions = [...(first ? [] : [{ name: 'moveUp', label: tr('categories.moveUp', { name: category.name }) }]), ...(last ? [] : [{ name: 'moveDown', label: tr('categories.moveDown', { name: category.name }) }])];
  const onAction = (e: AccessibilityActionEvent) => {
    if (e.nativeEvent.actionName === 'moveUp') onStep?.(-1);
    if (e.nativeEvent.actionName === 'moveDown') onStep?.(1);
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, backgroundColor: t.colors.surface, borderRadius: t.radius.md, borderWidth: 1, borderColor: t.colors.border, paddingHorizontal: 12 }}>
      {grip ? (
        <View accessible accessibilityLabel={tr('categories.reorder', { name: category.name })} accessibilityHint={tr('categories.reorderHint')} accessibilityActions={actions} onAccessibilityAction={onAction} testID={`category-grip-${category.id}`} style={{ alignSelf: 'stretch', flexDirection: 'row' }}>
          {grip}
        </View>
      ) : (
        <Icon name="folder-outline" size={18} color={t.colors.textMuted} />
      )}
      <TextInput
        value={value}
        onChangeText={setValue}
        onEndEditing={() => {
          const v = value.trim();
          if (v && v !== category.name) void onRename(category.id, v);
          else setValue(category.name);
        }}
        accessibilityLabel={tr('categories.rename', { name: category.name })}
        style={{ flex: 1, paddingVertical: 12, color: t.colors.text, fontFamily: sans.regular, fontSize: t.type.body.fontSize }}
        selectionColor={t.colors.primary}
      />
      {onDelete ? <IconButton name="trash-outline" label={tr('categories.deleteLabel', { name: category.name })} size={18} color={t.tones.danger.solid} onPress={onDelete} /> : <AppText variant="caption" tone="muted" />}
    </View>
  );
}

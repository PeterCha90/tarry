import { memo, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { FadeIn, useAnimatedStyle, useReducedMotion, withSpring, withTiming } from 'react-native-reanimated';
import { rowReflow } from '@/ui/motion';
import type { Todo } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { sans } from '@/theme/fonts';
import { AppText, Icon } from '@/ui/primitives';
import { formatDue } from '@/lib/format';
import { haptic } from '@/native/haptics';
import { GRIP_WIDTH } from '@/ui/sortable';
import { dueState } from './todoLogic';

/** One ruled line of the notepaper; the red margin sits at PAPER_MARGIN_X (checkbox column to its left). */
export const PAPER_ROW = 56;
export const PAPER_MARGIN_X = 62;
/** The strip at a row's left that holds the drag grip (done rows keep it empty so the checkboxes line up). */
export const GRIP_W = GRIP_WIDTH;

export interface TodoRowProps {
  todo: Todo;
  categoryName?: string | null;
  highlighted?: boolean;
  now: number;
  onToggle: (todo: Todo) => void;
  onDelete: (todo: Todo) => void;
  onOpen: (todo: Todo) => void;
  /** Shows a category chip on the row that picks the category in place (no editor round trip). */
  onPickCategory?: (todo: Todo) => void;
  /** The drag handle of a row that can be moved; left out, the strip stays empty. */
  grip?: ReactNode;
  /** One step up or down without a drag: what the grip offers to VoiceOver and TalkBack. */
  onStep?: (id: string, by: -1 | 1) => void;
  first?: boolean;
  last?: boolean;
}

function Action({ side, icon, label, color }: { side: 'left' | 'right'; icon: 'checkmark' | 'trash'; label: string; color: string }) {
  return (
    <View style={[styles.action, { backgroundColor: color, alignItems: side === 'left' ? 'flex-start' : 'flex-end' }]}>
      <View style={styles.actionInner}>
        <Icon name={icon} size={22} color="#FFFFFF" />
        <AppText variant="caption" weight="bold" style={{ color: '#FFFFFF' }}>
          {label}
        </AppText>
      </View>
    </View>
  );
}

export const TodoRow = memo(function TodoRow({ todo, categoryName, highlighted, now, onToggle, onDelete, onOpen, onPickCategory, grip, onStep, first = false, last = false }: TodoRowProps) {
  const t = useTheme();
  const tr = useTr();
  const reduced = useReducedMotion();
  const ref = useRef<SwipeableMethods>(null);
  const state = dueState(todo, now);
  const dueTone = state === 'overdue' ? t.tones.danger.solid : state === 'soon' ? t.tones.warning.solid : t.colors.textMuted;
  // with the chip the category lives on the right, so the meta line only carries the due date
  const metaCategory = onPickCategory ? null : categoryName;
  const paper = t.paper;
  // a screen reader cannot drag: the grip offers "move up" and "move down" as actions instead
  const actions = [...(first ? [] : [{ name: 'moveUp', label: tr('todo.moveUp', { title: todo.title }) }]), ...(last ? [] : [{ name: 'moveDown', label: tr('todo.moveDown', { title: todo.title }) }])];
  const onAction = (e: AccessibilityActionEvent) => {
    if (e.nativeEvent.actionName === 'moveUp') onStep?.(todo.id, -1);
    if (e.nativeEvent.actionName === 'moveDown') onStep?.(todo.id, 1);
  };
  const memoLine = todo.memo?.split('\n').find((l) => l.trim())?.trim();

  return (
    <Animated.View layout={reduced ? undefined : rowReflow()} entering={reduced ? undefined : FadeIn.duration(200)} style={{ overflow: 'hidden' }}>
      <ReanimatedSwipeable
        ref={ref}
        testID={`todo-swipe-${todo.id}`}
        friction={1.6}
        overshootLeft={false}
        overshootRight={false}
        leftThreshold={72}
        rightThreshold={72}
        renderLeftActions={() => <Action side="left" icon="checkmark" label={todo.done ? tr('todo.undone') : tr('todo.done')} color={t.tones.success.solid} />}
        renderRightActions={() => <Action side="right" icon="trash" label={tr('common.delete')} color={t.tones.danger.solid} />}
        onSwipeableOpen={(direction) => {
          if (direction === 'right') {
            // Swiped right: left actions revealed -> toggle complete.
            haptic.success();
            onToggle(todo);
            ref.current?.close();
          } else {
            haptic.warning();
            onDelete(todo);
          }
        }}
      >
        <Pressable
          testID={`todo-row-${todo.id}`}
          accessibilityRole="button"
          accessibilityLabel={`${todo.title}${todo.due_at ? `, ${formatDue(todo.due_at, now)}` : ''}${todo.done ? tr('todo.doneSuffix') : ''}`}
          onPress={() => onOpen(todo)}
          style={[styles.row, { backgroundColor: highlighted ? t.colors.primarySubtle : paper.bg, borderBottomColor: paper.rule }]}
        >
          <View pointerEvents="none" style={[styles.margin, { backgroundColor: paper.margin }]} />
          <View style={styles.gripCell}>
            {grip ? (
              <View
                accessible
                accessibilityLabel={tr('todo.reorder', { title: todo.title })}
                accessibilityHint={tr('todo.reorderHint')}
                accessibilityActions={actions}
                onAccessibilityAction={onAction}
                // a tap on the grip is not a tap on the row: it must not open the editor
                onStartShouldSetResponder={() => true}
                testID={`todo-grip-${todo.id}`}
                style={{ flex: 1, flexDirection: 'row' }}
              >
                {grip}
              </View>
            ) : null}
          </View>
          <Pressable
            testID={`todo-check-${todo.id}`}
            accessibilityRole="checkbox"
            accessibilityLabel={tr('todo.doneMark', { title: todo.title })}
            accessibilityState={{ checked: todo.done }}
            hitSlop={{ top: 10, bottom: 10, left: 0, right: 6 }}
            onPress={() => {
              haptic.success();
              onToggle(todo);
            }}
            style={styles.checkCell}
          >
            <CheckBox done={todo.done} reduced={reduced} />
          </Pressable>
          <View style={{ flex: 1, minWidth: 0, paddingLeft: 14, paddingVertical: 6 }}>
            <AppText weight="semibold" numberOfLines={1} style={todo.done ? { textDecorationLine: 'line-through', color: t.colors.textMuted, fontFamily: sans.medium } : { color: paper.text }}>
              {todo.title}
            </AppText>
            {memoLine ? (
              <AppText variant="caption" tone="muted" numberOfLines={1} testID={`todo-memo-${todo.id}`}>
                {memoLine}
              </AppText>
            ) : null}
            {todo.due_at || metaCategory ? (
              <View style={styles.meta}>
                {todo.due_at ? (
                  <View style={styles.metaItem}>
                    <Icon name="time-outline" size={13} color={todo.done ? t.colors.textMuted : dueTone} />
                    <AppText variant="caption" numberOfLines={1} style={{ color: todo.done ? t.colors.textMuted : dueTone }}>
                      {formatDue(todo.due_at, now)}
                      {state === 'overdue' ? tr('todo.overdue') : ''}
                    </AppText>
                  </View>
                ) : null}
                {metaCategory ? (
                  <AppText variant="caption" tone="muted">
                    {metaCategory}
                  </AppText>
                ) : null}
              </View>
            ) : null}
          </View>
          {onPickCategory ? (
            <Pressable
              testID={`todo-category-${todo.id}`}
              accessibilityRole="button"
              accessibilityLabel={tr('todo.categoryLabel', { title: todo.title, category: categoryName ?? tr('todo.uncategorized') })}
              accessibilityHint={tr('todo.categoryHint')}
              hitSlop={8}
              onPress={() => {
                haptic.tap();
                onPickCategory(todo);
              }}
              style={({ pressed }) => [
                styles.catChip,
                {
                  borderRadius: t.radius.full,
                  borderColor: categoryName ? 'transparent' : t.colors.borderStrong,
                  borderStyle: categoryName ? 'solid' : 'dashed',
                  backgroundColor: pressed ? t.colors.primarySubtle : categoryName ? t.colors.surfaceSunken : 'transparent',
                  opacity: todo.done ? 0.6 : 1,
                },
              ]}
            >
              <AppText variant="caption" weight="medium" numberOfLines={1} style={{ maxWidth: 64, color: categoryName ? t.colors.text : t.colors.textMuted }}>
                {categoryName ?? tr('todo.categoryShort')}
              </AppText>
              <Icon name="chevron-down" size={12} color={t.colors.textMuted} />
            </Pressable>
          ) : null}
          <Pressable
            testID={`todo-trash-${todo.id}`}
            accessibilityRole="button"
            accessibilityLabel={tr('todo.deleteMark', { title: todo.title })}
            hitSlop={4}
            onPress={() => {
              haptic.warning();
              onDelete(todo);
            }}
            style={styles.trash}
          >
            <Icon name="trash-outline" size={18} color={t.colors.textMuted} />
          </Pressable>
        </Pressable>
      </ReanimatedSwipeable>
    </Animated.View>
  );
});

function CheckBox({ done, reduced }: { done: boolean; reduced: boolean }) {
  const t = useTheme();
  const style = useAnimatedStyle(() => ({
    transform: [{ scale: reduced ? withTiming(done ? 1 : 0, { duration: 0 }) : withSpring(done ? 1 : 0, { duration: 260, dampingRatio: 0.55 }) }],
  }));
  return (
    <View style={[styles.box, { borderColor: done ? t.colors.primary : t.colors.borderStrong, backgroundColor: done ? t.colors.primary : t.paper.bg }]}>
      <Animated.View style={style}>
        <Icon name="checkmark" size={16} color={t.colors.primaryText} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', minHeight: PAPER_ROW, paddingRight: 6, borderBottomWidth: 1 },
  margin: { position: 'absolute', top: 0, bottom: 0, left: PAPER_MARGIN_X, width: 1.5 },
  gripCell: { width: GRIP_W, alignSelf: 'stretch' },
  checkCell: { width: PAPER_MARGIN_X - GRIP_W, paddingLeft: 2, alignSelf: 'stretch', alignItems: 'flex-start', justifyContent: 'center' },
  box: { width: 24, height: 24, borderRadius: 7, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  meta: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 1 },
  catChip: { flexDirection: 'row', alignItems: 'center', gap: 3, height: 28, paddingLeft: 10, paddingRight: 8, borderWidth: 1, marginLeft: 6 },
  trash: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  action: { width: 110, justifyContent: 'center', paddingHorizontal: 22 },
  actionInner: { alignItems: 'center', gap: 2 },
});

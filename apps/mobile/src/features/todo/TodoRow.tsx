import { memo, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { FadeIn, LinearTransition, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import type { Todo } from '@tarry/shared';
import { useTheme } from '@/theme';
import { AppText, Icon } from '@/ui/primitives';
import { formatDue } from '@/lib/format';
import { haptic } from '@/native/haptics';
import { dueState } from './todoLogic';

export interface TodoRowProps {
  todo: Todo;
  categoryName?: string | null;
  highlighted?: boolean;
  now: number;
  onToggle: (todo: Todo) => void;
  onDelete: (todo: Todo) => void;
  onOpen: (todo: Todo) => void;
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

export const TodoRow = memo(function TodoRow({ todo, categoryName, highlighted, now, onToggle, onDelete, onOpen }: TodoRowProps) {
  const t = useTheme();
  const ref = useRef<SwipeableMethods>(null);
  const state = dueState(todo, now);
  const dueTone = state === 'overdue' ? t.tones.danger.solid : state === 'soon' ? t.tones.warning.solid : t.colors.textMuted;

  return (
    <Animated.View layout={LinearTransition.springify().damping(22)} entering={FadeIn.duration(200)} style={{ marginHorizontal: t.spacing.lg, borderRadius: t.radius.lg, overflow: 'hidden' }}>
      <ReanimatedSwipeable
        ref={ref}
        testID={`todo-swipe-${todo.id}`}
        friction={1.6}
        overshootLeft={false}
        overshootRight={false}
        leftThreshold={72}
        rightThreshold={72}
        renderLeftActions={() => <Action side="left" icon="checkmark" label={todo.done ? '되돌리기' : '완료'} color={t.tones.success.solid} />}
        renderRightActions={() => <Action side="right" icon="trash" label="삭제" color={t.tones.danger.solid} />}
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
          accessibilityLabel={`${todo.title}${todo.due_at ? `, ${formatDue(todo.due_at, now)}` : ''}${todo.done ? ', 완료' : ''}`}
          onPress={() => onOpen(todo)}
          style={[styles.row, { backgroundColor: highlighted ? t.colors.primarySubtle : t.colors.surface, borderColor: highlighted ? t.colors.primary : t.colors.border }]}
        >
          <Pressable
            testID={`todo-check-${todo.id}`}
            accessibilityRole="checkbox"
            accessibilityLabel={`${todo.title} 완료 표시`}
            accessibilityState={{ checked: todo.done }}
            hitSlop={10}
            onPress={() => {
              haptic.success();
              onToggle(todo);
            }}
          >
            <CheckCircle done={todo.done} />
          </Pressable>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText weight="medium" numberOfLines={2} style={todo.done ? { textDecorationLine: 'line-through', color: t.colors.textMuted } : undefined}>
              {todo.title}
            </AppText>
            {todo.due_at || categoryName ? (
              <View style={styles.meta}>
                {todo.due_at ? (
                  <View style={styles.metaItem}>
                    <Icon name="time-outline" size={13} color={todo.done ? t.colors.textMuted : dueTone} />
                    <AppText variant="caption" style={{ color: todo.done ? t.colors.textMuted : dueTone }}>
                      {formatDue(todo.due_at, now)}
                      {state === 'overdue' ? ' · 지났어요' : ''}
                    </AppText>
                  </View>
                ) : null}
                {categoryName ? (
                  <AppText variant="caption" tone="muted">
                    {categoryName}
                  </AppText>
                ) : null}
              </View>
            ) : null}
          </View>
        </Pressable>
      </ReanimatedSwipeable>
    </Animated.View>
  );
});

function CheckCircle({ done }: { done: boolean }) {
  const t = useTheme();
  const style = useAnimatedStyle(() => ({ transform: [{ scale: withSpring(done ? 1 : 0, { duration: 260, dampingRatio: 0.55 }) }] }));
  return (
    <View style={[styles.circle, { borderColor: done ? t.colors.primary : t.colors.borderStrong, backgroundColor: done ? t.colors.primary : 'transparent' }]}>
      <Animated.View style={style}>
        <Icon name="checkmark" size={16} color={t.colors.primaryText} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14, borderWidth: StyleSheet.hairlineWidth },
  circle: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  meta: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  action: { width: 110, justifyContent: 'center', paddingHorizontal: 22 },
  actionInner: { alignItems: 'center', gap: 2 },
});

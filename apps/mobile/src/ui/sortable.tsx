import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, usePanGesture, type PanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { haptic } from '@/native/haptics';
import { useTheme } from '@/theme';

/** How long a row takes to step aside or slide home. */
export const SHIFT_MS = 160;

export function tick(): void {
  haptic.tap();
}

function pickUp(): void {
  haptic.medium();
}

/** Six dots in two columns: the usual sign for "drag me". */
export function GripDots({ color }: { color: string }) {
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

/** The handle of a draggable row: the pan lives here only, so the rest of the row keeps its own touches. */
export function DragGrip({ pan, style }: { pan: PanGesture; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <GestureDetector gesture={pan}>
      {/* the row's own left padding belongs to the grip: a bigger target without a wider row */}
      <View style={[{ width: 40, marginLeft: -12, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' }, style]}>
        <GripDots color={t.colors.textMuted} />
      </View>
    </GestureDetector>
  );
}

/** The look of a row in the hand and of the one sliding home: above its neighbours, a little lifted. */
export function liftedStyle(held: boolean, settling: boolean, reduced: boolean, ms: number, translateY: number) {
  'worklet';
  return {
    zIndex: held ? 3 : settling ? 2 : 0,
    shadowOpacity: held ? 0.16 : 0,
    transform: [{ translateY }, { scale: withTiming(held && !reduced ? 1.02 : 1, { duration: ms }) }],
  };
}

export const liftedBase = { shadowColor: '#000', shadowRadius: 10, shadowOffset: { width: 0, height: 4 } } as const;

/** Top of `id` when the rows stand in `order`, each as high as `heights` says (`fallback` when not measured yet). */
function topOf(order: string[], heights: Record<string, number>, id: string, fallback: number): number {
  'worklet';
  let y = 0;
  for (let i = 0; i < order.length; i++) {
    const key = order[i]!;
    if (key === id) return y;
    y += heights[key] ?? fallback;
  }
  return y;
}

interface StackShared {
  order: SharedValue<string[]>;
  heights: SharedValue<Record<string, number>>;
  activeId: SharedValue<string | null>;
  settlingId: SharedValue<string | null>;
  dragTop: SharedValue<number>;
  settled: SharedValue<boolean>;
}

/**
 * Rows of different heights that can be dragged into a new order. Until every row has been measured they stand in the
 * flow; after that each sits at the sum of the heights above it by a transform, so a drag only rewrites an order on the
 * UI thread and a drop cannot flash the old order. The pan of a row lives on its grip (see `DragGrip`).
 */
export function SortableStack<T extends { id: string }>({
  items,
  dragTestID,
  rowTestID,
  fallbackHeight,
  onDrop,
  onDragging,
  renderItem,
}: {
  items: T[];
  dragTestID: (id: string) => string;
  rowTestID: (id: string) => string;
  /** The height a row not measured yet counts as. */
  fallbackHeight: number;
  /** Every id in the order it was dropped in (only called when the order changed). */
  onDrop: (ids: string[]) => void;
  /** true while a row is in the hand: the page behind should not scroll. */
  onDragging?: (dragging: boolean) => void;
  renderItem: (item: T, grip: ReactNode, index: number) => ReactNode;
}) {
  const ids = items.map((i) => i.id);
  const idsKey = ids.join('|');
  const [heights, setHeights] = useState<Record<string, number>>({});
  const heightsRef = useRef<Record<string, number>>({});
  const order = useSharedValue<string[]>(ids);
  const heightsSV = useSharedValue<Record<string, number>>({});
  const activeId = useSharedValue<string | null>(null);
  const settlingId = useSharedValue<string | null>(null);
  const dragTop = useSharedValue(0);
  const settled = useSharedValue(false);
  const shared: StackShared = { order, heights: heightsSV, activeId, settlingId, dragTop, settled };
  const latest = useRef({ ids, onDrop, onDragging });
  latest.current = { ids, onDrop, onDragging };

  const placed = ids.length > 0 && ids.every((id) => (heights[id] ?? 0) > 0);
  const total = ids.reduce((sum, id) => sum + (heights[id] ?? 0), 0);

  useEffect(() => {
    // a row in the hand owns the order until it is dropped; its drop then sends the whole order
    if (activeId.value === null) order.value = latest.current.ids;
  }, [idsKey, activeId, order]);
  useEffect(() => {
    settled.value = false;
    if (!placed) return;
    const id = setTimeout(() => {
      settled.value = true;
    }, 120);
    return () => clearTimeout(id);
  }, [placed, settled]);

  const onHeight = useCallback(
    (id: string, height: number) => {
      if (heightsRef.current[id] === height) return;
      const next = { ...heightsRef.current, [id]: height };
      heightsRef.current = next;
      heightsSV.value = next;
      setHeights(next);
    },
    [heightsSV],
  );
  const drop = useCallback((dropped: string[]) => {
    latest.current.onDragging?.(false);
    if (dropped.join('|') !== latest.current.ids.join('|')) latest.current.onDrop(dropped);
  }, []);
  const lift = useCallback(() => latest.current.onDragging?.(true), []);

  return (
    <View style={placed ? { height: total } : undefined}>
      {items.map((item, i) => (
        <SortableItem key={item.id} id={item.id} placed={placed} shared={shared} fallback={fallbackHeight} dragTestID={dragTestID(item.id)} rowTestID={rowTestID(item.id)} onHeight={onHeight} onDrop={drop} onLift={lift}>
          {(grip) => renderItem(item, grip, i)}
        </SortableItem>
      ))}
    </View>
  );
}

function SortableItem({
  id,
  placed,
  shared,
  fallback,
  dragTestID,
  rowTestID,
  onHeight,
  onDrop,
  onLift,
  children,
}: {
  id: string;
  placed: boolean;
  shared: StackShared;
  fallback: number;
  dragTestID: string;
  rowTestID: string;
  onHeight: (id: string, height: number) => void;
  onDrop: (ids: string[]) => void;
  onLift: () => void;
  children: (grip: ReactNode) => ReactNode;
}) {
  const reduced = useReducedMotion();
  const startTop = useSharedValue(0);
  const { order, heights, activeId, settlingId, dragTop, settled } = shared;

  const pan = usePanGesture({
    testID: dragTestID,
    // vertical first: a sideways start on the grip is left to the row's own swipe
    activeOffsetY: [-3, 3],
    failOffsetX: [-14, 14],
    onBegin: () => {
      if (!settled.value || activeId.value !== null || !order.value.includes(id)) return;
      startTop.value = topOf(order.value, heights.value, id, fallback);
      dragTop.value = startTop.value;
      activeId.value = id;
    },
    onActivate: () => {
      if (activeId.value !== id) return;
      scheduleOnRN(pickUp);
      scheduleOnRN(onLift);
    },
    onUpdate: (e) => {
      if (activeId.value !== id) return;
      const now = order.value;
      const hs = heights.value;
      let total = 0;
      for (let i = 0; i < now.length; i++) total += hs[now[i]!] ?? fallback;
      const mine = hs[id] ?? fallback;
      const top = Math.min(Math.max(startTop.value + e.translationY, 0), Math.max(total - mine, 0));
      dragTop.value = top;
      // among the other rows (stacked without it) it goes in front of the first one whose middle is below its top
      const next: string[] = [];
      let inserted = false;
      let acc = 0;
      for (let i = 0; i < now.length; i++) {
        const key = now[i]!;
        if (key === id) continue;
        const h = hs[key] ?? fallback;
        if (!inserted && top < acc + h / 2) {
          next.push(id);
          inserted = true;
        }
        next.push(key);
        acc += h;
      }
      if (!inserted) next.push(id);
      let same = next.length === now.length;
      for (let i = 0; same && i < next.length; i++) if (next[i] !== now[i]) same = false;
      if (same) return;
      order.value = next;
      scheduleOnRN(tick); // one per place passed
    },
    onFinalize: () => {
      if (activeId.value !== id) return;
      activeId.value = null;
      settlingId.value = id; // stays above its neighbours while it slides home
      scheduleOnRN(onDrop, order.value);
    },
  });

  const style = useAnimatedStyle(() => {
    const held = activeId.value === id;
    const ms = reduced || !settled.value ? 0 : SHIFT_MS;
    const home = topOf(order.value, heights.value, id, fallback);
    return liftedStyle(held, settlingId.value === id, reduced, ms, held ? dragTop.value : withTiming(home, { duration: ms }));
  });

  return (
    <Animated.View
      testID={rowTestID}
      onLayout={(e) => onHeight(id, Math.round(e.nativeEvent.layout.height))}
      style={[placed ? { position: 'absolute', top: 0, left: 0, right: 0 } : null, liftedBase, placed ? style : null]}
    >
      {children(<DragGrip pan={pan} style={{ width: 30, marginLeft: 0 }} />)}
    </Animated.View>
  );
}

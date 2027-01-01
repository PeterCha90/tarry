import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions, type FlatList, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedScrollHandler, useAnimatedStyle, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { CalendarEvent } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { useDogClearance } from '@/state/app';
import { AppText } from '@/ui/primitives';
import { formatEventRange, formatTime, monthName, sameDay, startOfDay, weekdayLong, weekdayShort } from '@/lib/format';
import { tint } from './calendarColor';
import { MAX_FIRST_INDEX, PAGE_DAYS, STRIP_DAYS, allDayByDay, dayAtIndex, hourLabel, indexAtOffset, initialScrollY, layoutDay, nowOffset, stripIndexOf, stripStart } from './calendarLogic';

/**
 * Mobile week view: PAGE_DAYS (4) day columns on screen at a time, on a horizontally scrolling strip of days that
 * snaps per day. The hour gutter is fixed on the left, the day headers + all-day row ride a UI-thread translateX
 * that follows the strip, and one vertical ScrollView scrolls the gutter and every column together.
 * Layout: head (clip) / all-day (clip) / vertical ScrollView [gutter | horizontal FlatList of day columns].
 */
export const HOUR_PX = 48;
const GUTTER = 40;
const HEAD_BUFFER = 8; // header cells rendered beyond the visible page on each side
const INDICES = Array.from({ length: STRIP_DAYS }, (_, i) => i);

interface Props {
  /** First visible day. Changing it (prev/next/today) scrolls the strip; swiping reports back through onFirstChange. */
  first: Date;
  onFirstChange: (day: Date) => void;
  events: CalendarEvent[];
  onEvent: (ev: CalendarEvent) => void;
  onSlot: (day: Date, hour: number) => void;
  /** Calendar colour of an event; null/absent = primary look. */
  colorOf?: (ev: CalendarEvent) => string | null;
}

export function WeekTimeGrid({ first, onFirstChange, events, onEvent, onSlot, colorOf }: Props) {
  const t = useTheme();
  const dogClearance = useDogClearance();
  const tr = useTr();
  const reduced = useReducedMotion();
  const { width: screenW } = useWindowDimensions();
  const start = useMemo(() => stripStart(new Date()), []);
  const colW = Math.floor((screenW - 2 * t.spacing.sm - 2 - GUTTER) / PAGE_DAYS);
  const today = new Date();
  const todayMs = startOfDay(today).getTime();

  const firstIdx = stripIndexOf(start, first);
  const idxRef = useRef(firstIdx);
  const [headIdx, setHeadIdx] = useState(firstIdx);
  const list = useRef<FlatList<number>>(null);
  const scroller = useRef<{ scrollTo: (o: { y: number; animated?: boolean }) => void }>(null);
  const [viewportH, setViewportH] = useState(0);
  const scrolledY = useRef(false);
  const scrollX = useSharedValue(firstIdx * colW);
  const lastIdx = useSharedValue(firstIdx);

  const onIdx = useCallback(
    (idx: number) => {
      idxRef.current = idx;
      setHeadIdx(idx);
      onFirstChange(dayAtIndex(start, idx));
    },
    [onFirstChange, start],
  );

  const onScroll = useAnimatedScrollHandler(
    {
      onScroll: (e) => {
        scrollX.value = e.contentOffset.x;
        const idx = indexAtOffset(e.contentOffset.x, colW);
        if (idx !== lastIdx.value) {
          lastIdx.value = idx;
          scheduleOnRN(onIdx, idx);
        }
      },
    },
    [colW, onIdx],
  );

  // External jumps (prev/next/today/month tap): scroll so `first` is the first visible column.
  useEffect(() => {
    if (colW <= 0 || idxRef.current === firstIdx) {
      // the parent may hold a day outside the strip: pull it back to the clamped day
      if (!sameDay(dayAtIndex(start, firstIdx), first)) onFirstChange(dayAtIndex(start, firstIdx));
      return;
    }
    idxRef.current = firstIdx;
    lastIdx.value = firstIdx;
    list.current?.scrollToOffset({ offset: firstIdx * colW, animated: !reduced });
    if (reduced) setHeadIdx(firstIdx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstIdx, first.getTime()]);

  // Vertical auto-scroll once, when the viewport is measured.
  useEffect(() => {
    if (viewportH === 0 || scrolledY.current) return;
    scrolledY.current = true;
    const showsToday = PAGE_DAYS > 0 && firstIdx <= stripIndexOf(start, today) && stripIndexOf(start, today) < firstIdx + PAGE_DAYS;
    scroller.current?.scrollTo({ y: initialScrollY(new Date(), showsToday, HOUR_PX, viewportH), animated: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewportH]);

  const onLayout = useCallback((e: LayoutChangeEvent) => setViewportH(e.nativeEvent.layout.height), []);

  const lo = Math.max(0, headIdx - HEAD_BUFFER);
  const hi = Math.min(MAX_FIRST_INDEX + PAGE_DAYS - 1, headIdx + PAGE_DAYS + HEAD_BUFFER);
  const headDays = useMemo(() => {
    const out: Date[] = [];
    for (let i = lo; i <= hi; i += 1) out.push(dayAtIndex(start, i));
    return out;
  }, [lo, hi, start]);
  const allDay = useMemo(() => allDayByDay(events, headDays), [events, headDays]);
  const hasAllDay = allDay.some((l) => l.length > 0);
  const railStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -scrollX.value }] }));
  const railBase = { width: headDays.length * colW, marginLeft: lo * colW, flexDirection: 'row' as const };

  const renderItem = useCallback(
    ({ item }: { item: number }): ReactElement => (
      <DayColumn dayMs={dayAtIndex(start, item).getTime()} width={colW} events={events} todayMs={todayMs} onEvent={onEvent} onSlot={onSlot} colorOf={colorOf} />
    ),
    [start, colW, events, todayMs, onEvent, onSlot, colorOf],
  );
  const getItemLayout = useCallback((_: unknown, index: number) => ({ length: colW, offset: colW * index, index }), [colW]);

  return (
    <View
      testID="week-strip"
      accessibilityLabel={tr('calendar.weekGrid')}
      style={{ flex: 1, marginHorizontal: t.spacing.sm, marginBottom: t.spacing.sm, borderWidth: 1, borderColor: t.colors.border, borderRadius: 16, overflow: 'hidden', backgroundColor: t.colors.surface }}
    >
      <View style={{ flexDirection: 'row', backgroundColor: t.colors.surfaceSunken, borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
        <View style={{ width: GUTTER }} />
        <View style={{ flex: 1, overflow: 'hidden' }}>
          <Animated.View style={[railBase, railStyle]}>
            {headDays.map((d) => {
              const isToday = d.getTime() === todayMs;
              return (
                <View key={d.getTime()} accessibilityLabel={`${tr('time.dateLong', { month: monthName(d.getMonth()), day: d.getDate(), weekday: weekdayLong(d.getDay()) })}${isToday ? tr('calendar.todaySuffix') : ''}`} style={{ width: colW, alignItems: 'center', paddingVertical: 6 }}>
                  <AppText variant="caption" tone="muted" style={d.getDay() === 0 ? { color: t.tones.danger.solid } : undefined}>
                    {weekdayShort(d.getDay())}
                  </AppText>
                  <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: isToday ? t.colors.primary : 'transparent' }}>
                    <AppText weight={isToday ? 'bold' : 'semibold'} style={{ color: isToday ? t.colors.primaryText : t.colors.text }}>
                      {d.getDate()}
                    </AppText>
                  </View>
                </View>
              );
            })}
          </Animated.View>
        </View>
      </View>

      {hasAllDay ? (
        <View testID="week-allday" style={{ flexDirection: 'row', backgroundColor: t.colors.surfaceSunken, borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
          <View style={{ width: GUTTER, alignItems: 'flex-end', paddingRight: 4, paddingTop: 6 }}>
            <AppText variant="caption" tone="muted" style={{ fontSize: 10 }}>
              {tr('calendar.allDayShort')}
            </AppText>
          </View>
          <View style={{ flex: 1, overflow: 'hidden' }}>
            <Animated.View style={[railBase, railStyle]}>
              {allDay.map((l, i) => (
                <View key={i} style={{ width: colW, padding: 2, gap: 2, borderLeftWidth: 1, borderLeftColor: t.colors.border }}>
                  {l.map((e) => (
                    <Pressable
                      key={e.id}
                      testID={`event-${e.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${e.title}, ${formatEventRange(e.start_at, e.end_at, true)}`}
                      onPress={() => onEvent(e)}
                      style={{ backgroundColor: colorOf?.(e) ?? t.colors.primary, borderRadius: 5, paddingHorizontal: 4, paddingVertical: 1 }}
                    >
                      <AppText numberOfLines={1} weight="semibold" style={{ color: t.colors.primaryText, fontSize: 11, lineHeight: 15 }}>
                        {e.title}
                      </AppText>
                    </Pressable>
                  ))}
                </View>
              ))}
            </Animated.View>
          </View>
        </View>
      ) : null}

      <ScrollView ref={scroller as never} style={{ flex: 1 }} onLayout={onLayout} showsVerticalScrollIndicator={false} directionalLockEnabled testID="week-scroll" contentContainerStyle={dogClearance ? { paddingBottom: dogClearance } : undefined}>
        <View style={{ flexDirection: 'row', height: 24 * HOUR_PX }}>
          <View style={{ width: GUTTER }}>
            {Array.from({ length: 24 }, (_, h) => (
              <View key={h} style={{ height: HOUR_PX }}>
                <AppText variant="caption" tone="muted" style={{ fontSize: 9, lineHeight: 12, textAlign: 'right', paddingRight: 4, marginTop: -6 }}>
                  {hourLabel(h)}
                </AppText>
              </View>
            ))}
          </View>
          <Animated.FlatList
            ref={list as never}
            testID="week-days"
            horizontal
            data={INDICES}
            keyExtractor={String}
            renderItem={renderItem}
            getItemLayout={getItemLayout}
            initialScrollIndex={firstIdx}
            snapToInterval={colW}
            snapToAlignment="start"
            decelerationRate="fast"
            showsHorizontalScrollIndicator={false}
            directionalLockEnabled
            onScroll={onScroll}
            scrollEventThrottle={16}
            initialNumToRender={PAGE_DAYS + 2}
            maxToRenderPerBatch={4}
            windowSize={3}
            style={{ height: 24 * HOUR_PX }}
          />
        </View>
      </ScrollView>
    </View>
  );
}

const DayColumn = memo(function DayColumn({ dayMs, width, events, todayMs, onEvent, onSlot, colorOf }: { colorOf?: (e: CalendarEvent) => string | null; dayMs: number; width: number; events: CalendarEvent[]; todayMs: number; onEvent: (e: CalendarEvent) => void; onSlot: (d: Date, h: number) => void }) {
  const t = useTheme();
  const tr = useTr();
  const day = useMemo(() => new Date(dayMs), [dayMs]);
  const isToday = dayMs === todayMs;
  const placed = useMemo(() => layoutDay(events, day), [events, day]);
  return (
    <View style={{ width, borderLeftWidth: 1, borderLeftColor: t.colors.border }}>
      {Array.from({ length: 24 }, (_, h) => (
        <Pressable
          key={h}
          testID={`slot-${day.getMonth() + 1}-${day.getDate()}-${h}`}
          accessibilityRole="button"
          accessibilityLabel={tr('calendar.addAtHour', { when: tr('time.dayHour', { month: monthName(day.getMonth()), day: day.getDate(), h }) })}
          onPress={() => onSlot(day, h)}
          style={({ pressed }) => ({ height: HOUR_PX, borderBottomWidth: 1, borderBottomColor: t.colors.border, backgroundColor: pressed ? t.colors.primarySubtle : 'transparent' })}
        />
      ))}
      {placed.map((p) => {
        const short = p.height < 44;
        const colW = width / p.cols;
        const color = colorOf?.(p.event) ?? null;
        return (
          <Pressable
            key={p.event.id}
            testID={`event-${p.event.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${p.event.title}, ${formatEventRange(p.event.start_at, p.event.end_at, false)}`}
            onPress={() => onEvent(p.event)}
            style={{
              position: 'absolute',
              top: (p.top / 60) * HOUR_PX,
              height: Math.max((p.height / 60) * HOUR_PX - 2, 12),
              left: p.col * colW,
              width: Math.max(colW - 2, 8),
              paddingHorizontal: 3,
              paddingVertical: short ? 0 : 2,
              borderRadius: 6,
              borderLeftWidth: 3,
              borderLeftColor: color ?? t.colors.primary,
              backgroundColor: color ? tint(color) : t.colors.primarySubtle,
              overflow: 'hidden',
              justifyContent: short ? 'center' : 'flex-start',
            }}
          >
            <AppText numberOfLines={short ? 1 : 4} weight="semibold" style={{ fontSize: 11, lineHeight: 14 }}>
              {p.event.title}
            </AppText>
            {short ? null : (
              <AppText numberOfLines={1} tone="muted" style={{ fontSize: 9, lineHeight: 12 }}>
                {formatTime(p.event.start_at)}
              </AppText>
            )}
          </Pressable>
        );
      })}
      {isToday ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: nowOffset(new Date(), HOUR_PX), height: 2, backgroundColor: t.tones.danger.solid }} /> : null}
    </View>
  );
});

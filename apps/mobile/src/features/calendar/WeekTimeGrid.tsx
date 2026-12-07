import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, View, type LayoutChangeEvent } from 'react-native';
import type { CalendarEvent } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText } from '@/ui/primitives';
import { formatEventRange, formatTime, monthName, sameDay, weekdayLong, weekdayShort } from '@/lib/format';
import { tint } from './calendarColor';
import { allDayByDay, hourLabel, initialScrollY, layoutDay, nowOffset, weekDays } from './calendarLogic';

/** Mirrors the PC week view (apps/pc CalendarScreen TimeGrid): head, all-day row, scrolling 24h grid. */
export const HOUR_PX = 48;
const GUTTER = 40;

interface Props {
  cursor: Date;
  events: CalendarEvent[];
  onEvent: (ev: CalendarEvent) => void;
  onSlot: (day: Date, hour: number) => void;
  /** Calendar colour of an event; null/absent = primary look. */
  colorOf?: (ev: CalendarEvent) => string | null;
}

export function WeekTimeGrid({ cursor, events, onEvent, onSlot, colorOf }: Props) {
  const t = useTheme();
  const tr = useTr();
  const days = weekDays(cursor);
  const today = new Date();
  const allDay = allDayByDay(events, days);
  const hasAllDay = allDay.some((l) => l.length > 0);
  const showsToday = days.some((d) => sameDay(d, today));
  const scroller = useRef<{ scrollTo: (o: { y: number; animated?: boolean }) => void }>(null);
  const [viewportH, setViewportH] = useState(0);
  const scrolledFor = useRef<string | null>(null);

  // Auto-scroll once per visible week (and once the viewport is measured).
  const weekKey = days[0]!.toISOString();
  useEffect(() => {
    if (viewportH === 0 || scrolledFor.current === weekKey) return;
    scrolledFor.current = weekKey;
    scroller.current?.scrollTo({ y: initialScrollY(new Date(), showsToday, HOUR_PX, viewportH), animated: false });
  }, [weekKey, viewportH, showsToday]);

  const onLayout = useCallback((e: LayoutChangeEvent) => setViewportH(e.nativeEvent.layout.height), []);

  return (
    <View
      testID="week-strip"
      accessibilityLabel={tr('calendar.weekGrid')}
      style={{ flex: 1, marginHorizontal: t.spacing.sm, marginBottom: t.spacing.sm, borderWidth: 1, borderColor: t.colors.border, borderRadius: 16, overflow: 'hidden', backgroundColor: t.colors.surface }}
    >
      <View style={{ flexDirection: 'row', backgroundColor: t.colors.surfaceSunken, borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
        <View style={{ width: GUTTER }} />
        {days.map((d) => {
          const isToday = sameDay(d, today);
          return (
            <View key={d.toISOString()} accessibilityLabel={`${tr('time.dateLong', { month: monthName(d.getMonth()), day: d.getDate(), weekday: weekdayLong(d.getDay()) })}${isToday ? tr('calendar.todaySuffix') : ''}`} style={{ flex: 1, alignItems: 'center', paddingVertical: 6 }}>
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
      </View>

      {hasAllDay ? (
        <View testID="week-allday" style={{ flexDirection: 'row', backgroundColor: t.colors.surfaceSunken, borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
          <View style={{ width: GUTTER, alignItems: 'flex-end', paddingRight: 4, paddingTop: 6 }}>
            <AppText variant="caption" tone="muted" style={{ fontSize: 10 }}>
              {tr('calendar.allDayShort')}
            </AppText>
          </View>
          {allDay.map((list, i) => (
            <View key={i} style={{ flex: 1, padding: 2, gap: 2, borderLeftWidth: 1, borderLeftColor: t.colors.border }}>
              {list.map((e) => (
                <Pressable
                  key={e.id}
                  testID={`event-${e.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${e.title}, ${formatEventRange(e.start_at, e.end_at, true)}`}
                  onPress={() => onEvent(e)}
                  style={{ backgroundColor: colorOf?.(e) ?? t.colors.primary, borderRadius: 5, paddingHorizontal: 3, paddingVertical: 1 }}
                >
                  <AppText numberOfLines={1} weight="semibold" style={{ color: t.colors.primaryText, fontSize: 10, lineHeight: 14 }}>
                    {e.title}
                  </AppText>
                </Pressable>
              ))}
            </View>
          ))}
        </View>
      ) : null}

      <ScrollView ref={scroller as never}style={{ flex: 1 }} onLayout={onLayout} showsVerticalScrollIndicator={false} testID="week-scroll">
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
          {days.map((d) => (
            <DayColumn key={d.toISOString()} day={d} events={events} isToday={sameDay(d, today)} onEvent={onEvent} onSlot={onSlot} colorOf={colorOf} />
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const DayColumn = memo(function DayColumn({ day, events, isToday, onEvent, onSlot, colorOf }: { colorOf?: (e: CalendarEvent) => string | null; day: Date; events: CalendarEvent[]; isToday: boolean; onEvent: (e: CalendarEvent) => void; onSlot: (d: Date, h: number) => void }) {
  const t = useTheme();
  const tr = useTr();
  const [width, setWidth] = useState(0);
  const placed = layoutDay(events, day);
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ flex: 1, borderLeftWidth: 1, borderLeftColor: t.colors.border }}>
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
            <AppText numberOfLines={short ? 1 : 3} weight="semibold" style={{ fontSize: 10, lineHeight: 13 }}>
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

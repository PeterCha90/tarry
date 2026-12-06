import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Animated, { FadeIn } from 'react-native-reanimated';
import type { CalendarEvent } from '@tarry/shared';
import { useCalendar } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Button, Card, Chip, EmptyState, Icon, IconButton, PressableScale, Screen, ScreenHeader } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';
import { eventsOnDay, monthGrid, shiftCursor, weekDays, type CalendarView } from '@/features/calendar/calendarLogic';
import { WEEKDAYS_KO, formatDateShort, formatEventRange, formatMonth, sameDay, startOfDay } from '@/lib/format';
import { haptic } from '@/native/haptics';

const VIEWS: { key: CalendarView; label: string }[] = [
  { key: 'month', label: '월' },
  { key: 'week', label: '주' },
  { key: 'day', label: '일' },
];

export default function CalendarTab() {
  const t = useTheme();
  const toast = useToast();
  const cal = useCalendar();
  const params = useLocalSearchParams<{ date?: string }>();
  const [view, setView] = useState<CalendarView>('month');
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [connecting, setConnecting] = useState(false);

  // Notification tap: jump to the event's day.
  useEffect(() => {
    if (params.date) {
      const d = new Date(`${params.date}T00:00:00`);
      if (!Number.isNaN(d.getTime())) setCursor(d);
    }
  }, [params.date]);

  const connect = async () => {
    setConnecting(true);
    const res = await cal.connectGoogle();
    setConnecting(false);
    if (res.ok) {
      haptic.success();
      toast.show({ message: 'Google 캘린더를 연결했어요', tone: 'success' });
    } else toast.show({ message: res.error, tone: 'danger' });
  };

  const addEvent = () => router.push({ pathname: '/event-edit', params: { date: cursor.toISOString() } });
  const openEvent = (ev: CalendarEvent) => router.push({ pathname: '/event-edit', params: { id: ev.id } });

  if (!cal.connected) {
    return (
      <Screen testID="calendar-screen">
        <ScreenHeader title="Calendar" />
        <EmptyState
          icon="logo-google"
          title="Google 캘린더를 연결해 주세요"
          description="일정은 개인 Google 계정과 양방향으로 동기화돼요. Tarry에서 만든 일정은 Google 캘린더에도 들어가요."
          action={<Button label="Google 계정 연결" icon="logo-google" onPress={connect} loading={connecting} fullWidth={false} testID="connect-google" />}
        />
      </Screen>
    );
  }

  const title = view === 'day' ? formatDateShort(cursor) : view === 'week' ? `${formatMonth(cursor)} ${Math.ceil((cursor.getDate() + new Date(cursor.getFullYear(), cursor.getMonth(), 1).getDay()) / 7)}주차` : formatMonth(cursor);
  const today = new Date();
  const dayEvents = eventsOnDay(cal.events, cursor);

  return (
    <Screen testID="calendar-screen">
      <ScreenHeader title="Calendar" subtitle={cal.google?.google_email ?? undefined} right={<IconButton name="add" label="일정 추가" tone="primary" onPress={addEvent} testID="add-event" />} />

      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: t.spacing.lg, gap: t.spacing.sm }}>
        <IconButton name="chevron-back" label="이전" onPress={() => setCursor((c) => shiftCursor(c, view, -1))} testID="cal-prev" />
        <AppText variant="h4" style={{ flex: 1, textAlign: 'center' }} testID="cal-title">
          {title}
        </AppText>
        <IconButton name="chevron-forward" label="다음" onPress={() => setCursor((c) => shiftCursor(c, view, 1))} testID="cal-next" />
      </View>

      <View style={{ flexDirection: 'row', gap: t.spacing.sm, paddingHorizontal: t.spacing.lg, paddingVertical: t.spacing.sm, alignItems: 'center' }}>
        {VIEWS.map((v) => (
          <Chip key={v.key} label={v.label} selected={view === v.key} onPress={() => setView(v.key)} testID={`view-${v.key}`} />
        ))}
        <View style={{ flex: 1 }} />
        <Chip label="오늘" onPress={() => setCursor(startOfDay(new Date()))} testID="cal-today" />
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: t.spacing.xxxl }}>
        {view === 'month' ? <MonthGrid cursor={cursor} events={cal.events} today={today} onSelect={setCursor} /> : null}
        {view === 'week' ? <WeekStrip cursor={cursor} events={cal.events} today={today} onSelect={setCursor} /> : null}

        {view === 'week' ? (
          <View style={{ padding: t.spacing.lg, gap: t.spacing.lg }}>
            {weekDays(cursor).map((d) => {
              const evs = eventsOnDay(cal.events, d);
              return (
                <View key={d.toISOString()} style={{ gap: t.spacing.sm }}>
                  <AppText variant="label" tone={sameDay(d, today) ? 'primary' : 'muted'} weight="bold">
                    {formatDateShort(d)}
                    {sameDay(d, today) ? ' · 오늘' : ''}
                  </AppText>
                  {evs.length === 0 ? (
                    <AppText variant="caption" tone="muted">
                      일정 없음
                    </AppText>
                  ) : (
                    evs.map((ev) => <EventCard key={ev.id} ev={ev} onPress={() => openEvent(ev)} />)
                  )}
                </View>
              );
            })}
          </View>
        ) : (
          <View style={{ padding: t.spacing.lg, gap: t.spacing.sm }}>
            {view === 'month' ? (
              <AppText variant="label" tone="muted" weight="bold">
                {formatDateShort(cursor)}
              </AppText>
            ) : null}
            {dayEvents.length === 0 ? <EmptyState icon="sunny-outline" title="이 날은 일정이 없어요" description="오른쪽 위 + 버튼이나 채팅으로 일정을 만들 수 있어요" /> : dayEvents.map((ev) => <EventCard key={ev.id} ev={ev} onPress={() => openEvent(ev)} />)}
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

function MonthGrid({ cursor, events, today, onSelect }: { cursor: Date; events: CalendarEvent[]; today: Date; onSelect: (d: Date) => void }) {
  const t = useTheme();
  const days = monthGrid(cursor);
  return (
    <View style={{ paddingHorizontal: t.spacing.sm }} testID="month-grid">
      <View style={{ flexDirection: 'row' }}>
        {WEEKDAYS_KO.map((w, i) => (
          <View key={w} style={{ flex: 1, alignItems: 'center', paddingVertical: 6 }}>
            <AppText variant="caption" weight="semibold" style={{ color: i === 0 ? t.tones.danger.solid : t.colors.textMuted }}>
              {w}
            </AppText>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {days.map((d) => (
          <DayCell key={d.toISOString()} day={d} inMonth={d.getMonth() === cursor.getMonth()} selected={sameDay(d, cursor)} isToday={sameDay(d, today)} count={eventsOnDay(events, d).length} onPress={() => onSelect(d)} />
        ))}
      </View>
    </View>
  );
}

function WeekStrip({ cursor, events, today, onSelect }: { cursor: Date; events: CalendarEvent[]; today: Date; onSelect: (d: Date) => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', paddingHorizontal: t.spacing.sm }} testID="week-strip">
      {weekDays(cursor).map((d) => (
        <View key={d.toISOString()} style={{ flex: 1, alignItems: 'center' }}>
          <AppText variant="caption" tone="muted" weight="semibold">
            {WEEKDAYS_KO[d.getDay()]}
          </AppText>
          <DayCell day={d} inMonth selected={sameDay(d, cursor)} isToday={sameDay(d, today)} count={eventsOnDay(events, d).length} onPress={() => onSelect(d)} flexBasis="100%" />
        </View>
      ))}
    </View>
  );
}

function DayCell({ day, inMonth, selected, isToday, count, onPress, flexBasis = '14.285%' }: { day: Date; inMonth: boolean; selected: boolean; isToday: boolean; count: number; onPress: () => void; flexBasis?: `${number}%` }) {
  const t = useTheme();
  return (
    <Pressable
      testID={`day-${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`}
      accessibilityRole="button"
      accessibilityLabel={`${formatDateShort(day)}${count > 0 ? `, 일정 ${count}개` : ''}`}
      accessibilityState={{ selected }}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={{ width: flexBasis, alignItems: 'center', paddingVertical: 4 }}
    >
      <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: selected ? t.colors.primary : 'transparent', borderWidth: isToday && !selected ? 1.5 : 0, borderColor: t.colors.primary }}>
        <AppText weight={selected || isToday ? 'bold' : 'regular'} style={{ color: selected ? t.colors.primaryText : !inMonth ? t.colors.borderStrong : day.getDay() === 0 ? t.tones.danger.solid : t.colors.text }}>
          {day.getDate()}
        </AppText>
      </View>
      <View style={{ flexDirection: 'row', gap: 3, height: 6, marginTop: 2 }}>
        {Array.from({ length: Math.min(count, 3) }).map((_, i) => (
          <View key={i} style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: t.colors.primary, opacity: inMonth ? 1 : 0.4 }} />
        ))}
      </View>
    </Pressable>
  );
}

function EventCard({ ev, onPress }: { ev: CalendarEvent; onPress: () => void }) {
  const t = useTheme();
  return (
    <Animated.View entering={FadeIn.duration(180)}>
      <PressableScale testID={`event-${ev.id}`} accessibilityRole="button" accessibilityLabel={`${ev.title}, ${formatEventRange(ev.start_at, ev.end_at, ev.all_day)}`} onPress={onPress}>
        <Card style={{ flexDirection: 'row', gap: 12, alignItems: 'center', padding: t.spacing.md }} padded={false}>
          <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: t.colors.primary, marginLeft: 12, marginVertical: 12 }} />
          <View style={{ flex: 1, paddingVertical: 12 }}>
            <AppText weight="semibold">{ev.title}</AppText>
            <AppText variant="caption" tone="muted">
              {formatEventRange(ev.start_at, ev.end_at, ev.all_day)}
              {ev.location ? ` · ${ev.location}` : ''}
            </AppText>
          </View>
          {ev.google_event_id ? <Icon name="sync-outline" size={14} color={t.colors.textMuted} /> : <Icon name="cloud-upload-outline" size={14} color={t.colors.textMuted} />}
          <View style={{ width: 8 }} />
        </Card>
      </PressableScale>
    </Animated.View>
  );
}

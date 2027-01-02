import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Animated, { FadeIn } from 'react-native-reanimated';
import type { CalendarEvent } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useCalendar, useCoreStatus } from '@/data/hooks';
import { useTheme } from '@/theme';
import { useDogClearance } from '@/state/app';
import { AppText, Banner, Button, Card, Chip, EmptyState, Icon, IconButton, PressableScale, Screen, ScreenHeader } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';
import { Dropdown } from '@/ui/Dropdown';
import { PAGE_DAYS, eventsOnDay, monthGrid, rangeLabel, shiftCursor, type CalendarView } from '@/features/calendar/calendarLogic';
import { calendarColorOf, isCalendarShown, visibleEvents } from '@/features/calendar/calendarColor';
import { useCalendarView } from '@/features/calendar/viewPref';
import { WeekTimeGrid } from '@/features/calendar/WeekTimeGrid';
import { CalendarFilterSheet } from '@/features/calendar/CalendarFilterSheet';
import { addDays, formatDateShort, formatEventRange, formatMonth, sameDay, startOfDay, weekdaysShort } from '@/lib/format';
import { haptic } from '@/native/haptics';

const VIEWS: { key: CalendarView; label: 'calendar.month' | 'calendar.week' | 'calendar.day' }[] = [
  { key: 'month', label: 'calendar.month' },
  { key: 'week', label: 'calendar.week' },
  { key: 'day', label: 'calendar.day' },
];

export default function CalendarTab() {
  const t = useTheme();
  const dogClearance = useDogClearance();
  const tr = useTr();
  const toast = useToast();
  const cal = useCalendar();
  const ai = useCoreStatus().aiEnabled === true;
  const params = useLocalSearchParams<{ date?: string }>();
  const [view, setView] = useCalendarView();
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [connecting, setConnecting] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);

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
      toast.show({ message: tr('calendar.connected'), tone: 'success' });
    } else toast.show({ message: res.error, tone: 'danger' });
  };

  const addEvent = () => router.push({ pathname: '/event-edit', params: { date: cursor.toISOString() } });
  const addEventAt = useCallback((day: Date, hour: number) => router.push({ pathname: '/event-edit', params: { date: day.toISOString(), hour: String(hour) } }), []);
  const openEvent = useCallback((ev: CalendarEvent) => router.push({ pathname: '/event-edit', params: { id: ev.id } }), []);
  // week view: the cursor is the first visible day of the 4-day strip; prev/next page by 4 days
  const events = useMemo(() => visibleEvents(cal.events, cal.calendars), [cal.events, cal.calendars]);
  const colorOf = useMemo(() => calendarColorOf(cal.calendars), [cal.calendars]);
  const step = (dir: 1 | -1) => setCursor((c) => (view === 'week' ? addDays(c, dir * PAGE_DAYS) : shiftCursor(c, view, dir)));

  if (!cal.connected) {
    return (
      <Screen testID="calendar-screen">
        <ScreenHeader title="Calendar" />
        <EmptyState
          icon="logo-google"
          title={tr('calendar.connectTitle')}
          description={tr('calendar.connectDesc')}
          action={<Button label={tr('calendar.connectButton')} icon="logo-google" onPress={connect} loading={connecting} fullWidth={false} testID="connect-google" />}
        />
      </Screen>
    );
  }

  const title = view === 'day' ? formatDateShort(cursor) : view === 'week' ? rangeLabel(cursor, PAGE_DAYS) : formatMonth(cursor);
  const today = new Date();
  const dayEvents = eventsOnDay(events, cursor);

  return (
    <Screen testID="calendar-screen">
      <ScreenHeader
        title="Calendar"
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs }}>
            {cal.calendars.length > 1 ? (
              <IconButton name={cal.calendars.some((c) => !isCalendarShown(c)) ? 'funnel' : 'funnel-outline'} label={tr('calendar.visibleCalendars')} onPress={() => setFilterOpen(true)} testID="calendar-filter" />
            ) : null}
            <Dropdown testID="view-mode" label={tr('calendar.viewMode')} value={view} onChange={(v) => void setView(v as CalendarView)} options={VIEWS.map((v) => ({ key: v.key, label: tr(v.label) }))} maxWidth={96} />
            <Chip label={tr('common.today')} onPress={() => setCursor(startOfDay(new Date()))} testID="cal-today" />
            <IconButton name="add" label={tr('calendar.addEvent')} tone="primary" onPress={addEvent} testID="add-event" />
          </View>
        }
      />

      {!cal.canListCalendars ? (
        <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.sm }}>
          <Banner
            tone="info"
            icon="information-circle"
            text={tr('calendar.reconnectBanner')}
            action={<Button label={tr('calendar.reconnect')} size="sm" variant="secondary" fullWidth={false} onPress={connect} loading={connecting} testID="reconnect-google" />}
          />
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.sm, gap: t.spacing.sm }}>
        <IconButton name="chevron-back" label={tr('calendar.prev')} onPress={() => step(-1)} testID="cal-prev" />
        <AppText variant="h4" style={{ flex: 1, textAlign: 'center' }} testID="cal-title">
          {title}
        </AppText>
        <IconButton name="chevron-forward" label={tr('calendar.next')} onPress={() => step(1)} testID="cal-next" />
      </View>

      {view === 'week' ? (
        <WeekTimeGrid first={cursor} onFirstChange={setCursor} events={events} onEvent={openEvent} onSlot={addEventAt} colorOf={colorOf} />
      ) : (
        <ScrollView testID="cal-scroll" contentContainerStyle={{ paddingBottom: t.spacing.xxxl + dogClearance }}>
          {view === 'month' ? <MonthGrid cursor={cursor} events={events} today={today} onSelect={setCursor} /> : null}
          <View style={{ padding: t.spacing.lg, gap: t.spacing.sm }}>
            {view === 'month' ? (
              <AppText variant="label" tone="muted" weight="bold">
                {formatDateShort(cursor)}
              </AppText>
            ) : null}
            {dayEvents.length === 0 ? <EmptyState icon="sunny-outline" title={tr('calendar.noEventsTitle')} description={tr(ai ? 'calendar.noEventsDesc' : 'calendar.noEventsDescNoAi')} /> : dayEvents.map((ev) => <EventCard key={ev.id} ev={ev} color={colorOf(ev)} onPress={() => openEvent(ev)} />)}
          </View>
        </ScrollView>
      )}
      <CalendarFilterSheet visible={filterOpen} onClose={() => setFilterOpen(false)} calendars={cal.calendars} setHidden={cal.setCalendarHidden} setSelected={cal.setCalendarSelected} />
    </Screen>
  );
}

function MonthGrid({ cursor, events, today, onSelect }: { cursor: Date; events: CalendarEvent[]; today: Date; onSelect: (d: Date) => void }) {
  const t = useTheme();
  const days = monthGrid(cursor);
  return (
    <View style={{ paddingHorizontal: t.spacing.sm }} testID="month-grid">
      <View style={{ flexDirection: 'row' }}>
        {weekdaysShort().map((w, i) => (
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

function DayCell({ day, inMonth, selected, isToday, count, onPress, flexBasis = '14.285%' }: { day: Date; inMonth: boolean; selected: boolean; isToday: boolean; count: number; onPress: () => void; flexBasis?: `${number}%` }) {
  const t = useTheme();
  const tr = useTr();
  return (
    <Pressable
      testID={`day-${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`}
      accessibilityRole="button"
      accessibilityLabel={`${formatDateShort(day)}${count > 0 ? tr('calendar.eventCount', { count }) : ''}`}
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

function EventCard({ ev, color, onPress }: { ev: CalendarEvent; color: string | null; onPress: () => void }) {
  const t = useTheme();
  return (
    <Animated.View entering={FadeIn.duration(180)}>
      <PressableScale testID={`event-${ev.id}`} accessibilityRole="button" accessibilityLabel={`${ev.title}, ${formatEventRange(ev.start_at, ev.end_at, ev.all_day)}`} onPress={onPress}>
        <Card style={{ flexDirection: 'row', gap: 12, alignItems: 'center', padding: t.spacing.md }} padded={false}>
          <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: color ?? t.colors.primary, marginLeft: 12, marginVertical: 12 }} />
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

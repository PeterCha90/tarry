import { useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Switch, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { allDayDates, allDayRange, isWritableCalendar, planReminders, ymdLocal, type CalendarEvent } from '@tarry/shared';
import { reminderOffsetLabel, remainingText } from '@/i18n/sharedText';
import { useTr } from '@/i18n';
import { useCalendar, useReminders } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Banner, Button, Chip, IconButton, Screen, ScreenHeader, TextField } from '@/ui/primitives';
import { DateTimeField } from '@/ui/DateTimeField';
import { ReminderEditor } from '@/ui/ReminderEditor';
import { useToast } from '@/ui/Toast';
import { planMessage } from '@/lib/planMessage';
import { haptic } from '@/native/haptics';

/** An all-day event's first date as a local Date (its row is stored at 00:00 UTC, which is not its local day everywhere). */
function allDayFirstLocal(ev: CalendarEvent): Date {
  const [y, m, d] = allDayDates(ev).first.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 9, 0, 0, 0);
}

/** Days after the first date that an all-day event also covers (0 = a single day). */
function allDaySpan(ev: CalendarEvent): number {
  const { first, last } = allDayDates(ev);
  return Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000);
}

function defaultStart(dateParam?: string, hourParam?: string): Date {
  const base = dateParam ? new Date(dateParam) : new Date();
  const now = new Date();
  const d = Number.isNaN(base.getTime()) ? new Date() : base;
  const sameDayAsNow = d.toDateString() === now.toDateString();
  // A tapped week-grid slot passes its hour explicitly.
  const slotHour = hourParam !== undefined && /^\d{1,2}$/.test(hourParam) ? Math.min(23, Number(hourParam)) : null;
  d.setHours(slotHour ?? (sameDayAsNow ? now.getHours() + 1 : 9), 0, 0, 0);
  return d;
}

export default function EventEdit() {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const { id, date, hour } = useLocalSearchParams<{ id?: string; date?: string; hour?: string }>();
  const cal = useCalendar();
  const reminders = useReminders();
  const existing = id ? cal.events.find((e) => e.id === id) : undefined;
  const existingCalendar = existing ? cal.calendars.find((c) => c.calendar_id === existing.calendar_id) : undefined;
  // events of reader / freeBusyReader calendars are never pushed to Google, so they can't be changed here
  const readOnly = !!existing && !!existingCalendar && !isWritableCalendar(existingCalendar);
  const writableCalendars = useMemo(() => cal.calendars.filter((c) => (c.selected || c.is_primary) && isWritableCalendar(c)), [cal.calendars]);
  const [calendarId, setCalendarId] = useState('primary');

  const initialStart = useMemo(
    () => (existing ? (existing.all_day ? allDayFirstLocal(existing) : new Date(existing.start_at)) : defaultStart(date, hour)),
    [existing, date, hour],
  );
  const [title, setTitle] = useState(existing?.title ?? '');
  const [location, setLocation] = useState(existing?.location ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [allDay, setAllDay] = useState(existing?.all_day ?? false);
  const [start, setStart] = useState<Date>(initialStart);
  const [end, setEnd] = useState<Date>(existing && !existing.all_day ? new Date(existing.end_at) : new Date(initialStart.getTime() + 3_600_000));
  const saved = existing ? reminders.byTarget[`event:${existing.id}`] : undefined;
  const [offsets, setOffsets] = useState<number[]>(saved ?? reminders.defaults);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = useMemo(() => (offsets.length === 0 ? null : planReminders({ targetAt: start, offsetsMin: offsets, now: Date.now(), kind: 'start' })), [start, offsets]);

  const changeStart = (d: Date | null) => {
    if (!d) return;
    // Keep the duration when moving the start.
    const dur = Math.max(end.getTime() - start.getTime(), 0);
    setStart(d);
    setEnd(new Date(d.getTime() + (dur || 3_600_000)));
  };

  const save = async () => {
    if (readOnly) return;
    if (!title.trim()) return setError(tr('calendar.needTitle'));
    if (!allDay && end.getTime() < start.getTime()) return setError(tr('calendar.endBeforeStart'));
    setBusy(true);
    setError(null);
    // all-day: store the picked date (and keep a multi-day event's length), never the local time of `start`
    const span = existing?.all_day ? allDaySpan(existing) : 0;
    const days = allDay
      ? allDayRange(ymdLocal(start), ymdLocal(new Date(start.getFullYear(), start.getMonth(), start.getDate() + span)))
      : null;
    const input = {
      title,
      description: description.trim() || null,
      location: location.trim() || null,
      allDay,
      startAt: days ? days.start_at : start.toISOString(),
      endAt: days ? days.end_at : end.toISOString(),
      ...(touched ? { reminderOffsetsMin: offsets } : {}),
      ...(!existing && calendarId !== 'primary' ? { calendarId } : {}),
    };
    const res = existing ? await cal.updateEvent(existing.id, input) : await cal.createEvent(input);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    haptic.success();
    toast.show({ message: planMessage(existing ? tr('calendar.saved') : tr('calendar.created'), res.value.plan), tone: 'success', durationMs: 4500 });
    router.back();
  };

  const remove = () => {
    if (!existing || readOnly) return;
    Alert.alert(tr('calendar.deleteConfirm'), tr('calendar.deleteNote'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('common.delete'),
        style: 'destructive',
        onPress: async () => {
          haptic.warning();
          await cal.deleteEvent(existing.id);
          router.back();
        },
      },
    ]);
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <ScreenHeader title={readOnly ? tr('calendar.viewTitle') : existing ? tr('calendar.editTitle') : tr('calendar.newTitle')} right={<IconButton name="close" label={tr('common.close')} tone="filled" onPress={() => router.back()} testID="close-editor" />} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.lg }} keyboardShouldPersistTaps="handled">
          {readOnly ? (
            <AppText variant="caption" tone="muted" testID="event-readonly-note">
              {tr('calendar.readOnlyNote')}
            </AppText>
          ) : null}
          {!existing && writableCalendars.length > 1 ? (
            <View style={{ gap: t.spacing.sm }}>
              <AppText variant="label" tone="muted">
                {tr('calendar.calendarField')}
              </AppText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm }}>
                {writableCalendars.map((c) => (
                  <Chip key={c.calendar_id} label={c.is_primary ? tr(c.selected ? 'calendar.myCalendar' : 'calendar.tarryOnly') : c.summary} selected={calendarId === c.calendar_id} onPress={() => setCalendarId(c.calendar_id)} testID={`calendar-chip-${c.calendar_id}`} />
                ))}
              </View>
            </View>
          ) : null}
          <TextField label={tr('calendar.titleField')} value={title} onChangeText={setTitle} placeholder={tr('calendar.titlePlaceholder')} autoFocus={!existing} testID="event-title-input" error={error} editable={!readOnly} />
          <TextField label={tr('calendar.locationField')} icon="location-outline" value={location} onChangeText={setLocation} placeholder={tr('calendar.optional')} testID="event-location-input" editable={!readOnly} />

          <View style={{ gap: t.spacing.sm }} pointerEvents={readOnly ? 'none' : 'auto'}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <AppText variant="label" tone="muted">
                {tr('calendar.timeField')}
              </AppText>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <AppText variant="label">{tr('calendar.allDay')}</AppText>
                <Switch value={allDay} onValueChange={setAllDay} trackColor={{ true: t.colors.primary }} disabled={readOnly} testID="all-day-switch" accessibilityLabel={tr('calendar.allDay')} />
              </View>
            </View>
            <DateTimeField label={tr('calendar.start')} value={start} onChange={changeStart} mode={allDay ? 'date' : 'datetime'} testID="start-field" />
            {!allDay ? <DateTimeField label={tr('calendar.end')} value={end} onChange={(d) => d && setEnd(d)} testID="end-field" /> : null}
          </View>

          {readOnly ? null : (
          <View style={{ gap: t.spacing.sm }}>
            <AppText variant="label" tone="muted">
              {tr('todo.reminders')}
            </AppText>
            <ReminderEditor
              offsets={offsets}
              onChange={(o) => {
                setOffsets(o);
                setTouched(true);
              }}
            />
            {preview && preview.skipped.length > 0 ? (
              <Banner tone="info" icon="information-circle" text={tr('todo.skipPreview', { remaining: remainingText(preview), skipped: preview.skipped.map((s) => reminderOffsetLabel(s.offset_min)).join(', ') })} />
            ) : null}
          </View>
          )}

          {/* description is read-only text on a read-only calendar; hide it when empty so it doesn't look editable */}
          {readOnly && !description ? null : (
            <TextField label={tr('calendar.memoField')} value={description} onChangeText={setDescription} placeholder={tr('calendar.optional')} multiline testID="event-memo-input" editable={!readOnly} />
          )}

          {readOnly ? null : <Button label={existing ? tr('common.save') : tr('calendar.create')} onPress={save} loading={busy} testID="save-event" />}
          {existing && !readOnly ? <Button label={tr('common.delete')} variant="danger" onPress={remove} testID="delete-event" /> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

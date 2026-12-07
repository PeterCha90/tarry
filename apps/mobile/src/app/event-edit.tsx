import { useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Switch, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { planReminders, reminderOffsetLabel } from '@tarry/shared';
import { useCalendar, useReminders } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Banner, Button, IconButton, Screen, ScreenHeader, TextField } from '@/ui/primitives';
import { DateTimeField } from '@/ui/DateTimeField';
import { ReminderEditor } from '@/ui/ReminderEditor';
import { useToast } from '@/ui/Toast';
import { planMessage } from '@/lib/planMessage';
import { haptic } from '@/native/haptics';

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
  const toast = useToast();
  const { id, date, hour } = useLocalSearchParams<{ id?: string; date?: string; hour?: string }>();
  const cal = useCalendar();
  const reminders = useReminders();
  const existing = id ? cal.events.find((e) => e.id === id) : undefined;

  const initialStart = useMemo(() => (existing ? new Date(existing.start_at) : defaultStart(date, hour)), [existing, date, hour]);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [location, setLocation] = useState(existing?.location ?? '');
  const [allDay, setAllDay] = useState(existing?.all_day ?? false);
  const [start, setStart] = useState<Date>(initialStart);
  const [end, setEnd] = useState<Date>(existing ? new Date(existing.end_at) : new Date(initialStart.getTime() + 3_600_000));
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
    if (!title.trim()) return setError('제목을 입력해 주세요');
    if (end.getTime() < start.getTime()) return setError('끝나는 시간이 시작보다 빠를 수 없어요');
    setBusy(true);
    setError(null);
    const input = {
      title,
      location: location.trim() || null,
      allDay,
      startAt: start.toISOString(),
      endAt: (allDay ? new Date(start.getTime() + 24 * 3_600_000) : end).toISOString(),
      ...(touched ? { reminderOffsetsMin: offsets } : {}),
    };
    const res = existing ? await cal.updateEvent(existing.id, input) : await cal.createEvent(input);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    haptic.success();
    toast.show({ message: planMessage(existing ? '일정을 저장했어요' : '일정을 만들었어요', res.value.plan), tone: 'success', durationMs: 4500 });
    router.back();
  };

  const remove = () => {
    if (!existing) return;
    Alert.alert('일정을 삭제할까요?', 'Google 캘린더에서도 지워져요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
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
      <ScreenHeader title={existing ? '일정 수정' : '새 일정'} right={<IconButton name="close" label="닫기" tone="filled" onPress={() => router.back()} testID="close-editor" />} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.lg }} keyboardShouldPersistTaps="handled">
          <TextField label="제목" value={title} onChangeText={setTitle} placeholder="예: 치과 진료" autoFocus={!existing} testID="event-title-input" error={error} />
          <TextField label="장소" icon="location-outline" value={location} onChangeText={setLocation} placeholder="선택" testID="event-location-input" />

          <View style={{ gap: t.spacing.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <AppText variant="label" tone="muted">
                시간
              </AppText>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <AppText variant="label">하루 종일</AppText>
                <Switch value={allDay} onValueChange={setAllDay} trackColor={{ true: t.colors.primary }} testID="all-day-switch" accessibilityLabel="하루 종일" />
              </View>
            </View>
            <DateTimeField label="시작" value={start} onChange={changeStart} mode={allDay ? 'date' : 'datetime'} testID="start-field" />
            {!allDay ? <DateTimeField label="끝" value={end} onChange={(d) => d && setEnd(d)} testID="end-field" /> : null}
          </View>

          <View style={{ gap: t.spacing.sm }}>
            <AppText variant="label" tone="muted">
              알림 (최대 5개)
            </AppText>
            <ReminderEditor
              offsets={offsets}
              onChange={(o) => {
                setOffsets(o);
                setTouched(true);
              }}
            />
            {preview && preview.skipped.length > 0 ? (
              <Banner tone="info" icon="information-circle" text={`${preview.remainingText}. ${preview.skipped.map((s) => reminderOffsetLabel(s.offset_min)).join(', ')} 알림은 이미 지나서 건너뛰어요`} />
            ) : null}
          </View>

          <Button label={existing ? '저장' : '만들기'} onPress={save} loading={busy} testID="save-event" />
          {existing ? <Button label="삭제" variant="danger" onPress={remove} testID="delete-event" /> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

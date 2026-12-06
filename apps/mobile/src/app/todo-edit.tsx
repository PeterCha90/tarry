import { useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { planReminders, reminderOffsetLabel } from '@tarry/shared';
import { useReminders, useTodos } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Banner, Button, Chip, IconButton, Screen, ScreenHeader, TextField } from '@/ui/primitives';
import { DateTimeField } from '@/ui/DateTimeField';
import { ReminderEditor } from '@/ui/ReminderEditor';
import { useToast } from '@/ui/Toast';
import { planMessage } from '@/lib/planMessage';
import { haptic } from '@/native/haptics';

export default function TodoEdit() {
  const t = useTheme();
  const toast = useToast();
  const { id, categoryId: presetCategory } = useLocalSearchParams<{ id?: string; categoryId?: string }>();
  const todos = useTodos();
  const reminders = useReminders();
  const existing = id ? todos.todos.find((x) => x.id === id) : undefined;

  const [title, setTitle] = useState(existing?.title ?? '');
  const [categoryId, setCategoryId] = useState<string | null>(existing?.category_id ?? presetCategory ?? null);
  const [due, setDue] = useState<Date | null>(existing?.due_at ? new Date(existing.due_at) : null);
  const saved = existing ? reminders.byTarget[`todo:${existing.id}`] : undefined;
  const [offsets, setOffsets] = useState<number[]>(saved ?? reminders.defaults);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // NOTI-9 preview: tell the user up front which reminders would be skipped.
  const preview = useMemo(() => {
    if (!due || offsets.length === 0) return null;
    return planReminders({ targetAt: due, offsetsMin: offsets, now: Date.now(), kind: 'due' });
  }, [due, offsets]);

  const save = async () => {
    if (!title.trim()) return setError('할 일을 입력해 주세요');
    setBusy(true);
    setError(null);
    const dueAt = due ? due.toISOString() : null;
    const res = existing
      ? await todos.updateTodo(existing.id, { title, categoryId, dueAt, ...(touched ? { reminderOffsetsMin: offsets } : {}) })
      : await todos.createTodo({ title, categoryId, dueAt, ...(touched ? { reminderOffsetsMin: offsets } : {}) });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    haptic.success();
    toast.show({ message: planMessage(existing ? '저장했어요' : '할 일을 추가했어요', res.value.plan), tone: 'success', durationMs: 4500 });
    router.back();
  };

  const remove = () => {
    if (!existing) return;
    Alert.alert('이 할 일을 삭제할까요?', existing.title, [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
        style: 'destructive',
        onPress: async () => {
          haptic.warning();
          await todos.deleteTodo(existing.id);
          router.back();
        },
      },
    ]);
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <ScreenHeader title={existing ? '할 일 수정' : '새 할 일'} right={<IconButton name="close" label="닫기" tone="filled" onPress={() => router.back()} testID="close-editor" />} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.lg }} keyboardShouldPersistTaps="handled">
          <TextField label="할 일" value={title} onChangeText={setTitle} placeholder="예: 금요일까지 보고서 쓰기" autoFocus={!existing} returnKeyType="done" testID="todo-title-input" error={error} />

          <View style={{ gap: t.spacing.sm }}>
            <AppText variant="label" tone="muted">
              카테고리
            </AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm }}>
              <Chip label="없음" selected={categoryId === null} onPress={() => setCategoryId(null)} />
              {todos.categories.map((c) => (
                <Chip key={c.id} label={c.name} selected={categoryId === c.id} onPress={() => setCategoryId(c.id)} testID={`cat-${c.name}`} />
              ))}
            </View>
          </View>

          <View style={{ gap: t.spacing.sm }}>
            <AppText variant="label" tone="muted">
              마감일
            </AppText>
            <DateTimeField label="마감" value={due} onChange={setDue} clearable testID="due-field" />
          </View>

          <View style={{ gap: t.spacing.sm }}>
            <AppText variant="label" tone="muted">
              알림 (최대 5개)
            </AppText>
            {due ? (
              <>
                <ReminderEditor
                  offsets={offsets}
                  onChange={(o) => {
                    setOffsets(o);
                    setTouched(true);
                  }}
                />
                {preview && preview.skipped.length > 0 ? (
                  <Banner
                    tone="info"
                    icon="information-circle"
                    text={`${preview.remainingText}. ${preview.skipped.map((s) => reminderOffsetLabel(s.offset_min)).join(', ')} 알림은 이미 지나서 건너뛰어요`}
                  />
                ) : null}
              </>
            ) : (
              <AppText variant="caption" tone="muted">
                마감일을 정하면 기본 알림({reminders.defaults.map(reminderOffsetLabel).join(', ') || '없음'})을 받아요
              </AppText>
            )}
          </View>

          <Button label={existing ? '저장' : '추가'} onPress={save} loading={busy} testID="save-todo" />
          {existing ? <Button label="삭제" variant="danger" onPress={remove} testID="delete-todo" /> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

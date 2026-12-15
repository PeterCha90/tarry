import { useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { TODO_MEMO_MAX } from '@tarry/client';
import { planReminders } from '@tarry/shared';
import { reminderOffsetLabel, remainingText } from '@/i18n/sharedText';
import { useTr } from '@/i18n';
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
  const tr = useTr();
  const toast = useToast();
  const { id, categoryId: presetCategory } = useLocalSearchParams<{ id?: string; categoryId?: string }>();
  const todos = useTodos();
  const reminders = useReminders();
  const existing = id ? todos.todos.find((x) => x.id === id) : undefined;

  const [title, setTitle] = useState(existing?.title ?? '');
  const [categoryId, setCategoryId] = useState<string | null>(existing?.category_id ?? presetCategory ?? null);
  const [due, setDue] = useState<Date | null>(existing?.due_at ? new Date(existing.due_at) : null);
  const [memo, setMemo] = useState(existing?.memo ?? '');
  // an untouched memo is left out of the save, so editing a title never rewrites it
  const memoChanged = memo.trim() !== (existing?.memo ?? '');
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
    if (!title.trim()) return setError(tr('todo.needTitle'));
    setBusy(true);
    setError(null);
    const dueAt = due ? due.toISOString() : null;
    const res = existing
      ? await todos.updateTodo(existing.id, { title, categoryId, dueAt, ...(memoChanged ? { memo } : {}), ...(touched ? { reminderOffsetsMin: offsets } : {}) })
      : await todos.createTodo({ title, categoryId, dueAt, ...(memo.trim() ? { memo } : {}), ...(touched ? { reminderOffsetsMin: offsets } : {}) });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    haptic.success();
    toast.show({ message: planMessage(existing ? tr('todo.saved') : tr('todo.added'), res.value.plan), tone: 'success', durationMs: 4500 });
    router.back();
  };

  const remove = () => {
    if (!existing) return;
    Alert.alert(tr('todo.deleteConfirm'), existing.title, [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('common.delete'),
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
      <ScreenHeader title={existing ? tr('todo.editTitle') : tr('todo.newTitle')} right={<IconButton name="close" label={tr('common.close')} tone="filled" onPress={() => router.back()} testID="close-editor" />} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.lg }} keyboardShouldPersistTaps="handled">
          <TextField label={tr('todo.fieldTodo')} value={title} onChangeText={setTitle} placeholder={tr('todo.todoPlaceholder')} autoFocus={!existing} returnKeyType="done" testID="todo-title-input" error={error} />

          <View style={{ gap: t.spacing.sm }}>
            <AppText variant="label" tone="muted">
              {tr('todo.category')}
            </AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm }}>
              <Chip label={tr('todo.categoryNone')} selected={categoryId === null} onPress={() => setCategoryId(null)} />
              {todos.categories.map((c) => (
                <Chip key={c.id} label={c.name} selected={categoryId === c.id} onPress={() => setCategoryId(c.id)} testID={`cat-${c.name}`} />
              ))}
            </View>
          </View>

          <View style={{ gap: t.spacing.sm }}>
            <AppText variant="label" tone="muted">
              {tr('todo.dueDate')}
            </AppText>
            <DateTimeField label={tr('todo.dueShort')} value={due} onChange={setDue} clearable testID="due-field" />
          </View>

          <View style={{ gap: t.spacing.sm }}>
            <AppText variant="label" tone="muted">
              {tr('todo.reminders')}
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
                    text={tr('todo.skipPreview', { remaining: remainingText(preview), skipped: preview.skipped.map((s) => reminderOffsetLabel(s.offset_min)).join(', ') })}
                  />
                ) : null}
              </>
            ) : (
              <AppText variant="caption" tone="muted">
                {tr('todo.defaultsHint', { list: reminders.defaults.map(reminderOffsetLabel).join(', ') || tr('common.none') })}
              </AppText>
            )}
          </View>

          {/* last field, so it scrolls into view above the keyboard (the ScrollView sits inside the KeyboardAvoidingView) */}
          <TextField label={tr('todo.memoField')} value={memo} onChangeText={setMemo} placeholder={tr('todo.memoPlaceholder')} multiline maxLength={TODO_MEMO_MAX} testID="todo-memo-input" />

          <Button label={existing ? tr('common.save') : tr('common.add')} onPress={save} loading={busy} testID="save-todo" />
          {existing ? <Button label={tr('common.delete')} variant="danger" onPress={remove} testID="delete-todo" /> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

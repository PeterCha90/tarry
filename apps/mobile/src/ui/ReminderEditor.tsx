import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MAX_REMINDERS_PER_ITEM, canAddReminder, offsetFromInput, reminderOffsetLabel, type OffsetUnit } from '@tarry/shared';
import { useTheme } from '@/theme';
import { Button, AppText, Chip, Icon, PressableScale, TextField } from './primitives';
import { haptic } from '@/native/haptics';

/** Offsets in minutes before the target. */
export const PRESET_OFFSETS_MIN = [0, 10, 30, 60, 120, 1440, 2880, 10080] as const;

const UNITS: { unit: OffsetUnit; label: string }[] = [
  { unit: 'minute', label: '분' },
  { unit: 'hour', label: '시간' },
  { unit: 'day', label: '일' },
];

export interface ReminderEditorProps {
  offsets: number[];
  onChange: (next: number[]) => void;
  max?: number;
  testID?: string;
}

/** Up to 5 reminders (NOTI-7): removable chips, presets, and a custom interval (NOTI-8). */
export function ReminderEditor({ offsets, onChange, max = MAX_REMINDERS_PER_ITEM, testID }: ReminderEditorProps) {
  const t = useTheme();
  const [adding, setAdding] = useState(false);
  const [customValue, setCustomValue] = useState('');
  const [unit, setUnit] = useState<OffsetUnit>('hour');
  const [error, setError] = useState<string | null>(null);

  const sorted = [...offsets].sort((a, b) => b - a);
  const full = !canAddReminder(offsets.length, max);

  const add = (minutes: number) => {
    if (offsets.includes(minutes)) {
      setError('이미 추가된 알림이에요');
      return;
    }
    if (full) {
      setError(`알림은 최대 ${max}개까지 추가할 수 있어요`);
      return;
    }
    haptic.tap();
    setError(null);
    onChange([...offsets, minutes]);
  };

  const addCustom = () => {
    const n = Number(customValue);
    const minutes = offsetFromInput(n, unit);
    if (minutes === null || customValue.trim() === '') {
      setError('올바른 숫자를 입력해 주세요');
      return;
    }
    add(minutes);
    setCustomValue('');
  };

  return (
    <View testID={testID} style={{ gap: t.spacing.sm }}>
      <View style={styles.wrap}>
        {sorted.length === 0 ? (
          <AppText variant="label" tone="muted">
            알림 없음
          </AppText>
        ) : (
          sorted.map((m) => (
            <PressableScale
              key={m}
              accessibilityRole="button"
              accessibilityLabel={`${reminderOffsetLabel(m)} 알림 삭제`}
              onPress={() => {
                haptic.tap();
                onChange(offsets.filter((o) => o !== m));
              }}
              style={[styles.pill, { backgroundColor: t.colors.primarySubtle, borderRadius: t.radius.full }]}
            >
              <Icon name="notifications" size={13} color={t.colors.primary} />
              <AppText variant="label" weight="semibold" style={{ color: t.colors.primary }}>
                {reminderOffsetLabel(m)}
              </AppText>
              <Icon name="close" size={14} color={t.colors.primary} />
            </PressableScale>
          ))
        )}
      </View>

      {adding ? (
        <View style={[styles.panel, { backgroundColor: t.colors.surfaceSunken, borderRadius: t.radius.md }]}>
          <View style={styles.wrap}>
            {PRESET_OFFSETS_MIN.map((m) => (
              <Chip key={m} label={reminderOffsetLabel(m)} selected={offsets.includes(m)} onPress={() => add(m)} />
            ))}
          </View>
          <AppText variant="label" tone="muted" style={{ marginTop: t.spacing.md }}>
            직접 입력
          </AppText>
          <View style={styles.customRow}>
            <TextField
              containerStyle={{ flex: 1 }}
              value={customValue}
              onChangeText={(v) => setCustomValue(v.replace(/\D/g, '').slice(0, 5))}
              placeholder="숫자"
              keyboardType="number-pad"
              accessibilityLabel="알림 간격 숫자"
              testID="custom-offset-input"
            />
            <View style={styles.wrap}>
              {UNITS.map((u) => (
                <Chip key={u.unit} label={u.label} selected={unit === u.unit} onPress={() => setUnit(u.unit)} />
              ))}
            </View>
          </View>
          <Button label="이 간격으로 추가" variant="secondary" size="sm" fullWidth={false} onPress={addCustom} testID="add-custom-offset" style={{ marginTop: t.spacing.sm }} />
        </View>
      ) : null}

      {error ? (
        <AppText variant="caption" tone="danger">
          {error}
        </AppText>
      ) : null}

      <Button
        label={adding ? '닫기' : full ? `최대 ${max}개까지 추가했어요` : '알림 추가'}
        icon={adding ? 'chevron-up' : 'add'}
        variant="ghost"
        size="sm"
        fullWidth={false}
        disabled={full && !adding}
        onPress={() => {
          setAdding((v) => !v);
          setError(null);
        }}
        testID="toggle-add-reminder"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7 },
  panel: { padding: 12 },
  customRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' },
});

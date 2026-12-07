import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MAX_REMINDERS_PER_ITEM, canAddReminder, offsetFromInput, type OffsetUnit } from '@tarry/shared';
import { reminderOffsetLabel } from '@/i18n/sharedText';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { Button, AppText, Chip, Icon, PressableScale, TextField } from './primitives';
import { haptic } from '@/native/haptics';

/** Offsets in minutes before the target. */
export const PRESET_OFFSETS_MIN = [0, 10, 30, 60, 120, 1440, 2880, 10080] as const;

const UNITS: { unit: OffsetUnit; label: 'reminders.unitMinute' | 'reminders.unitHour' | 'reminders.unitDay' }[] = [
  { unit: 'minute', label: 'reminders.unitMinute' },
  { unit: 'hour', label: 'reminders.unitHour' },
  { unit: 'day', label: 'reminders.unitDay' },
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
  const tr = useTr();
  const [adding, setAdding] = useState(false);
  const [customValue, setCustomValue] = useState('');
  const [unit, setUnit] = useState<OffsetUnit>('hour');
  const [error, setError] = useState<string | null>(null);

  const sorted = [...offsets].sort((a, b) => b - a);
  const full = !canAddReminder(offsets.length, max);

  const add = (minutes: number) => {
    if (offsets.includes(minutes)) {
      setError(tr('reminders.duplicate'));
      return;
    }
    if (full) {
      setError(tr('reminders.maxReached', { max }));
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
      setError(tr('reminders.invalidNumber'));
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
            {tr('reminders.none')}
          </AppText>
        ) : (
          sorted.map((m) => (
            <PressableScale
              key={m}
              accessibilityRole="button"
              accessibilityLabel={tr('reminders.deleteLabel', { label: reminderOffsetLabel(m) })}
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
            {tr('reminders.custom')}
          </AppText>
          <View style={styles.customRow}>
            <TextField
              containerStyle={{ flex: 1 }}
              value={customValue}
              onChangeText={(v) => setCustomValue(v.replace(/\D/g, '').slice(0, 5))}
              placeholder={tr('reminders.number')}
              keyboardType="number-pad"
              accessibilityLabel={tr('reminders.numberLabel')}
              testID="custom-offset-input"
            />
            <View style={styles.wrap}>
              {UNITS.map((u) => (
                <Chip key={u.unit} label={tr(u.label)} selected={unit === u.unit} onPress={() => setUnit(u.unit)} />
              ))}
            </View>
          </View>
          <Button label={tr('reminders.addCustom')} variant="secondary" size="sm" fullWidth={false} onPress={addCustom} testID="add-custom-offset" style={{ marginTop: t.spacing.sm }} />
        </View>
      ) : null}

      {error ? (
        <AppText variant="caption" tone="danger">
          {error}
        </AppText>
      ) : null}

      <Button
        label={adding ? tr('common.close') : full ? tr('reminders.full', { max }) : tr('reminders.add')}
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

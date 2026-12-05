import { Platform, Pressable, StyleSheet, View } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid, type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useTheme } from '@/theme';
import { formatDateShort, formatTime } from '@/lib/format';
import { AppText, Icon } from './primitives';

export interface DateTimeFieldProps {
  label: string;
  value: Date | null;
  onChange: (next: Date | null) => void;
  mode?: 'datetime' | 'date';
  /** Allow clearing (todo due date is optional). */
  clearable?: boolean;
  placeholder?: string;
  testID?: string;
}

/** Native date(-time) picker row: compact inline picker on iOS, dialogs on Android. */
export function DateTimeField({ label, value, onChange, mode = 'datetime', clearable, placeholder = '설정 안 함', testID }: DateTimeFieldProps) {
  const t = useTheme();

  const openAndroid = () => {
    const base = value ?? new Date();
    DateTimePickerAndroid.open({
      value: base,
      mode: 'date',
      onChange: (e: DateTimePickerEvent, d?: Date) => {
        if (e.type !== 'set' || !d) return;
        if (mode === 'date') return onChange(d);
        DateTimePickerAndroid.open({
          value: d,
          mode: 'time',
          onChange: (e2: DateTimePickerEvent, d2?: Date) => {
            if (e2.type === 'set' && d2) onChange(d2);
          },
        });
      },
    });
  };

  return (
    <View testID={testID} style={[styles.row, { backgroundColor: t.colors.surface, borderColor: t.colors.border, borderRadius: t.radius.md }]}>
      <Icon name={mode === 'date' ? 'calendar-outline' : 'time-outline'} size={18} color={t.colors.textMuted} />
      <AppText variant="body" style={{ flex: 1 }}>
        {label}
      </AppText>
      {Platform.OS === 'ios' && value ? (
        <DateTimePicker value={value} mode={mode === 'date' ? 'date' : 'datetime'} display="compact" locale="ko-KR" onChange={(_e, d) => d && onChange(d)} />
      ) : (
        <Pressable accessibilityRole="button" accessibilityLabel={`${label} 선택`} onPress={() => (Platform.OS === 'ios' ? onChange(roundedNow()) : openAndroid())}>
          <AppText variant="body" tone={value ? 'primary' : 'muted'} weight="medium">
            {value ? `${formatDateShort(value)}${mode === 'datetime' ? ` ${formatTime(value)}` : ''}` : placeholder}
          </AppText>
        </Pressable>
      )}
      {clearable && value ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${label} 지우기`} hitSlop={8} onPress={() => onChange(null)}>
          <Icon name="close-circle" size={20} color={t.colors.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

function roundedNow(): Date {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return d;
}

const styles = StyleSheet.create({
  row: { minHeight: 50, borderWidth: 1, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
});

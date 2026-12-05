import { useState } from 'react';
import { Text, View } from 'react-native';
import { radius, spacing } from '@tarry/shared/tokens';
import { monthGrid } from '../calendar.js';
import { WEEKDAY_LABELS, isSameDay, parseIsoDate, toIsoDate } from '../format.js';
import { textStyle, themedStyles } from '../theme.js';
import { IconGlyph, Sheet, Touch } from '../ui.js';

const useStyles = themedStyles((t) => ({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: spacing.sm },
  title: textStyle(t, 'h4', { fontWeight: '600' }),
  week: { flexDirection: 'row' },
  weekday: textStyle(t, 'caption', { flex: 1, textAlign: 'center', color: t.colors.textMuted, paddingVertical: spacing.xs }),
  cell: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.full },
  cellText: textStyle(t, 'body'),
  footer: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: spacing.md },
  footerText: textStyle(t, 'label', { color: t.colors.primary, fontWeight: '600', padding: spacing.sm }),
}));

/** Month-grid date picker in a bottom sheet (pure JS, no native picker dependency). */
export function DatePickerSheet({
  visible,
  value,
  title,
  onClose,
  onPick,
  onClear,
}: {
  visible: boolean;
  /** `YYYY-MM-DD` or undefined. */
  value: string | undefined;
  title: string;
  onClose: () => void;
  onPick: (isoDate: string) => void;
  onClear?: () => void;
}) {
  const { t, s } = useStyles();
  const selected = parseIsoDate(value);
  const base = selected ?? new Date();
  const [cursor, setCursor] = useState({ year: base.getFullYear(), month: base.getMonth() });
  const today = new Date();
  const weeks = monthGrid(cursor.year, cursor.month);

  const shift = (delta: number) => {
    const d = new Date(cursor.year, cursor.month + delta, 1);
    setCursor({ year: d.getFullYear(), month: d.getMonth() });
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <View style={s.head}>
        <Touch onPress={() => shift(-1)} label="이전 달" style={{ padding: spacing.sm }}>
          <IconGlyph name="chevron-left" size={22} color={t.colors.text} />
        </Touch>
        <Text style={s.title} accessibilityLiveRegion="polite">{`${cursor.year}년 ${cursor.month + 1}월`}</Text>
        <Touch onPress={() => shift(1)} label="다음 달" style={{ padding: spacing.sm }}>
          <IconGlyph name="chevron-right" size={22} color={t.colors.text} />
        </Touch>
      </View>
      <View style={s.week}>
        {WEEKDAY_LABELS.map((w) => (
          <Text key={w} style={s.weekday}>
            {w}
          </Text>
        ))}
      </View>
      {weeks.map((week, wi) => (
        <View key={wi} style={s.week}>
          {week.map((cell) => {
            const isSel = selected ? isSameDay(cell.date, selected) : false;
            const isToday = isSameDay(cell.date, today);
            return (
              <Touch
                key={cell.date.getTime()}
                onPress={() => onPick(toIsoDate(cell.date))}
                label={`${cell.date.getMonth() + 1}월 ${cell.date.getDate()}일`}
                selected={isSel}
                style={[
                  s.cell,
                  isSel ? { backgroundColor: t.colors.primary } : isToday ? { borderWidth: 1, borderColor: t.colors.primary } : null,
                ]}
              >
                <Text
                  style={[
                    s.cellText,
                    !cell.inMonth ? { color: t.colors.borderStrong } : null,
                    isSel ? { color: t.colors.primaryText, fontWeight: '700' } : null,
                  ]}
                >
                  {cell.date.getDate()}
                </Text>
              </Touch>
            );
          })}
        </View>
      ))}
      <View style={s.footer}>
        {onClear ? (
          <Touch onPress={onClear} label="날짜 지우기">
            <Text style={[s.footerText, { color: t.colors.textMuted }]}>지우기</Text>
          </Touch>
        ) : (
          <View />
        )}
        <Touch onPress={() => onPick(toIsoDate(today))} label="오늘 선택">
          <Text style={s.footerText}>오늘</Text>
        </Touch>
      </View>
    </Sheet>
  );
}

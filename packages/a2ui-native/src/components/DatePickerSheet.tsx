import { useState } from 'react';
import { Text, View } from 'react-native';
import { radius, spacing } from '@tarry/shared/tokens';
import { monthGrid } from '../calendar.js';
import { weekdayLabels, isSameDay, parseIsoDate, toIsoDate } from '../format.js';
import { textStyle, themedStyles, sans } from '../theme.js';
import { IconGlyph, Sheet, Touch } from '../ui.js';
import { useI18n } from '../i18n.js';

const useStyles = themedStyles((t) => ({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: spacing.sm },
  title: textStyle(t, 'h4', { fontFamily: sans.semibold }),
  week: { flexDirection: 'row' },
  weekday: textStyle(t, 'caption', { flex: 1, textAlign: 'center', color: t.colors.textMuted, paddingVertical: spacing.xs }),
  cell: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.full },
  cellText: textStyle(t, 'body'),
  footer: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: spacing.md },
  footerText: textStyle(t, 'label', { color: t.colors.primary, fontFamily: sans.semibold, padding: spacing.sm }),
}));

interface DatePickerSheetProps {
  visible: boolean;
  /** `YYYY-MM-DD` or undefined. */
  value: string | undefined;
  title: string;
  onClose: () => void;
  onPick: (isoDate: string) => void;
  onClear?: () => void;
}

/** Month-grid date picker in a bottom sheet (pure JS, no native picker dependency). */
export function DatePickerSheet({ visible, title, onClose, ...calendar }: DatePickerSheetProps) {
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <Calendar {...calendar} />
    </Sheet>
  );
}

/** The sheet renders nothing while hidden, so this mounts on every open and starts on the value's month. */
function Calendar({ value, onPick, onClear }: Pick<DatePickerSheetProps, 'value' | 'onPick' | 'onClear'>) {
  const { t, s } = useStyles();
  const { tx, lang } = useI18n();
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
    <>
      <View style={s.head}>
        <Touch onPress={() => shift(-1)} label={tx.prevMonth} style={{ padding: spacing.sm }}>
          <IconGlyph name="chevron-left" size={22} color={t.colors.text} />
        </Touch>
        <Text style={s.title} accessibilityLiveRegion="polite">{tx.monthTitle(cursor.year, cursor.month)}</Text>
        <Touch onPress={() => shift(1)} label={tx.nextMonth} style={{ padding: spacing.sm }}>
          <IconGlyph name="chevron-right" size={22} color={t.colors.text} />
        </Touch>
      </View>
      <View style={s.week}>
        {weekdayLabels(lang).map((w) => (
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
                label={tx.dayLabel(cell.date.getMonth(), cell.date.getDate())}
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
                    isSel ? { color: t.colors.primaryText, fontFamily: sans.bold } : null,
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
          <Touch onPress={onClear} label={tx.clearDate}>
            <Text style={[s.footerText, { color: t.colors.textMuted }]}>{tx.clear}</Text>
          </Touch>
        ) : (
          <View />
        )}
        <Touch onPress={() => onPick(toIsoDate(today))} label={tx.pickToday}>
          <Text style={s.footerText}>{tx.today}</Text>
        </Touch>
      </View>
    </>
  );
}

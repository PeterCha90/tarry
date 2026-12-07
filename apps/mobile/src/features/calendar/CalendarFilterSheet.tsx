import { View } from 'react-native';
import type { GoogleCalendar } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText, Icon, PressableScale } from '@/ui/primitives';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { haptic } from '@/native/haptics';
import type { Result } from '@/data/ports';
import { isCalendarShown } from './calendarColor';

type Setter = (calendarId: string, value: boolean) => Promise<Result>;

/**
 * Show or hide whole calendars from the Calendar tab. Hiding is view-only (`hidden`): the calendar keeps syncing,
 * so both directions are instant. Checking a calendar that is not synced at all (`selected` off) also turns its
 * sync on; its events then arrive from Google a moment later. The primary calendar always stays visible.
 */
export function CalendarFilterSheet({ visible, onClose, calendars, setHidden, setSelected }: { visible: boolean; onClose: () => void; calendars: GoogleCalendar[]; setHidden: Setter; setSelected: Setter }) {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();

  const toggle = async (c: GoogleCalendar) => {
    haptic.tap();
    // both setters update the cached list first, so the row and the views change right away
    const jobs: Promise<Result>[] = [];
    if (isCalendarShown(c)) {
      jobs.push(setHidden(c.calendar_id, true));
    } else {
      if (c.hidden) jobs.push(setHidden(c.calendar_id, false));
      if (!c.selected) jobs.push(setSelected(c.calendar_id, true));
    }
    const failed = (await Promise.all(jobs)).find((r) => !r.ok);
    if (failed && !failed.ok) toast.show({ message: failed.error, tone: 'danger' });
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={tr('calendar.visibleCalendars')} testID="calendar-filter-sheet">
      <View style={{ gap: 2, paddingBottom: t.spacing.md }}>
        {calendars.map((c) => {
          const color = c.color ?? t.colors.primary;
          const shown = isCalendarShown(c);
          const locked = c.is_primary;
          return (
            <PressableScale
              key={c.calendar_id}
              testID={`calendar-filter-${c.calendar_id}`}
              accessibilityRole="checkbox"
              accessibilityLabel={c.is_primary ? tr('calendar.myCalendar') : c.summary}
              accessibilityState={{ checked: shown, disabled: locked }}
              disabled={locked}
              onPress={() => void toggle(c)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 4 }}
            >
              <View
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 6,
                  borderWidth: 2,
                  borderColor: color,
                  backgroundColor: shown ? color : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: locked ? 0.5 : 1,
                }}
              >
                {shown ? <Icon name="checkmark" size={15} color="#FFFFFF" /> : null}
              </View>
              <View style={{ flex: 1 }}>
                <AppText weight="medium" numberOfLines={1}>
                  {c.is_primary ? tr('calendar.myCalendar') : c.summary}
                </AppText>
                {locked ? (
                  <AppText variant="caption" tone="muted">
                    {tr('calendar.primaryAlways')}
                  </AppText>
                ) : null}
              </View>
            </PressableScale>
          );
        })}
      </View>
    </Sheet>
  );
}

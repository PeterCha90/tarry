import { useState } from 'react';
import { Switch, View } from 'react-native';
import { useTr } from '@/i18n';
import { useCalendar } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Banner, Button, Card, SectionTitle, Separator } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';
import { haptic } from '@/native/haptics';

/** Settings > "Google 캘린더": which of the account's calendars show in Tarry. */
export function GoogleCalendarsSection() {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const cal = useCalendar();
  const [syncing, setSyncing] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  if (!cal.connected) {
    return (
      <>
        <SectionTitle>{tr('settings.googleCalendars')}</SectionTitle>
        <AppText variant="caption" tone="muted" testID="calendars-hint" style={{ marginLeft: t.spacing.xs }}>
          {tr('settings.googleConnectHint')}
        </AppText>
      </>
    );
  }

  const toggle = async (calendarId: string, selected: boolean) => {
    setPending(calendarId);
    const res = await cal.setCalendarSelected(calendarId, selected);
    setPending(null);
    if (!res.ok) toast.show({ message: res.error, tone: 'danger' });
  };

  const sync = async () => {
    setSyncing(true);
    const res = await cal.syncNow();
    setSyncing(false);
    if (res.ok) {
      haptic.success();
      toast.show({ message: tr('settings.synced'), tone: 'success' });
    } else toast.show({ message: res.error, tone: 'danger' });
  };

  const reconnect = async () => {
    setConnecting(true);
    const res = await cal.connectGoogle();
    setConnecting(false);
    if (res.ok) toast.show({ message: tr('settings.reconnected'), tone: 'success' });
    else toast.show({ message: res.error, tone: 'danger' });
  };

  const primaryOff = cal.calendars.some((c) => c.is_primary && !c.selected);

  return (
    <>
      <SectionTitle>{tr('settings.googleCalendars')}</SectionTitle>
      <View style={{ gap: t.spacing.sm }}>
        {!cal.canListCalendars ? (
          <Banner
            tone="info"
            icon="information-circle"
            text={tr('calendar.reconnectBanner')}
            action={<Button label={tr('calendar.reconnect')} size="sm" variant="secondary" fullWidth={false} onPress={reconnect} loading={connecting} testID="settings-reconnect-google" />}
          />
        ) : null}
        <Card padded={false}>
          {cal.calendars.map((c, i) => {
            const readOnly = c.access_role === 'reader' || c.access_role === 'freeBusyReader';
            return (
              <View key={c.calendar_id}>
                {i > 0 ? <Separator /> : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, padding: t.spacing.md }}>
                  <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.color ?? t.colors.primary }} />
                  <View style={{ flex: 1 }}>
                    <AppText weight="semibold" numberOfLines={1}>
                      {c.summary}
                    </AppText>
                    {readOnly ? (
                      <AppText variant="caption" tone="muted">
                        {tr('calendar.readOnly')}
                      </AppText>
                    ) : null}
                  </View>
                  <Switch
                    value={c.selected}
                    disabled={pending === c.calendar_id}
                    onValueChange={(v) => toggle(c.calendar_id, v)}
                    trackColor={{ true: t.colors.primary }}
                    accessibilityLabel={c.summary}
                    testID={`calendar-toggle-${c.calendar_id}`}
                  />
                </View>
              </View>
            );
          })}
        </Card>
        {primaryOff ? (
          <AppText variant="caption" tone="muted" testID="primary-off-hint" style={{ marginLeft: t.spacing.xs }}>
            {tr('settings.primaryCalendarOffHint')}
          </AppText>
        ) : null}
        <Button label={tr('settings.syncNow')} variant="secondary" icon="sync-outline" onPress={sync} loading={syncing} testID="sync-now" />
      </View>
    </>
  );
}

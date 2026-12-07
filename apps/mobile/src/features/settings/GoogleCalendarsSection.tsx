import { useState } from 'react';
import { Switch, View } from 'react-native';
import { useCalendar } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Banner, Button, Card, SectionTitle, Separator } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';
import { haptic } from '@/native/haptics';

/** Settings > "Google 캘린더": which of the account's calendars show in Tarry. */
export function GoogleCalendarsSection() {
  const t = useTheme();
  const toast = useToast();
  const cal = useCalendar();
  const [syncing, setSyncing] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  if (!cal.connected) {
    return (
      <>
        <SectionTitle>Google 캘린더</SectionTitle>
        <AppText variant="caption" tone="muted" testID="calendars-hint" style={{ marginLeft: t.spacing.xs }}>
          Calendar 탭에서 Google 계정을 연결하면 캘린더를 고를 수 있어요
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
      toast.show({ message: '캘린더를 동기화했어요', tone: 'success' });
    } else toast.show({ message: res.error, tone: 'danger' });
  };

  const reconnect = async () => {
    setConnecting(true);
    const res = await cal.connectGoogle();
    setConnecting(false);
    if (res.ok) toast.show({ message: 'Google 캘린더를 다시 연결했어요', tone: 'success' });
    else toast.show({ message: res.error, tone: 'danger' });
  };

  return (
    <>
      <SectionTitle>Google 캘린더</SectionTitle>
      <View style={{ gap: t.spacing.sm }}>
        {!cal.canListCalendars ? (
          <Banner
            tone="info"
            icon="information-circle"
            text="다른 Google 캘린더도 가져오려면 다시 연결해 주세요"
            action={<Button label="다시 연결" size="sm" variant="secondary" fullWidth={false} onPress={reconnect} loading={connecting} testID="settings-reconnect-google" />}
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
                        읽기 전용
                      </AppText>
                    ) : null}
                  </View>
                  <Switch
                    value={c.selected}
                    disabled={c.is_primary || pending === c.calendar_id}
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
        <Button label="지금 동기화" variant="secondary" icon="sync-outline" onPress={sync} loading={syncing} testID="sync-now" />
      </View>
    </>
  );
}

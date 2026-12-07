import { ScrollView } from 'react-native';
import { router } from 'expo-router';
import { useTr } from '@/i18n';
import { useReminders } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Card, IconButton, Screen, ScreenHeader } from '@/ui/primitives';
import { ReminderEditor } from '@/ui/ReminderEditor';
import { useToast } from '@/ui/Toast';

/** NOTI-3: global default reminders applied to new todos/events (still editable per item). */
export default function ReminderSettings() {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const { defaults, setDefaults } = useReminders();
  return (
    <Screen edges={['top', 'bottom']} testID="reminder-settings-screen">
      <ScreenHeader title={tr('reminders.settingsTitle')} left={<IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.md }}>
        <AppText tone="muted">{tr('reminders.settingsBody')}</AppText>
        <Card>
          <ReminderEditor
            offsets={defaults}
            onChange={async (next) => {
              const res = await setDefaults(next);
              if (!res.ok) toast.show({ message: res.error, tone: 'danger' });
            }}
          />
        </Card>
        <AppText variant="caption" tone="muted">
          {tr('reminders.settingsNote')}
        </AppText>
      </ScrollView>
    </Screen>
  );
}

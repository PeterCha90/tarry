import { ScrollView } from 'react-native';
import { router } from 'expo-router';
import { useReminders } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Card, IconButton, Screen, ScreenHeader } from '@/ui/primitives';
import { ReminderEditor } from '@/ui/ReminderEditor';
import { useToast } from '@/ui/Toast';

/** NOTI-3: global default reminders applied to new todos/events (still editable per item). */
export default function ReminderSettings() {
  const t = useTheme();
  const toast = useToast();
  const { defaults, setDefaults } = useReminders();
  return (
    <Screen edges={['top', 'bottom']} testID="reminder-settings-screen">
      <ScreenHeader title="기본 알림 시간" left={<IconButton name="chevron-back" label="뒤로" onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.md }}>
        <AppText tone="muted">마감일이 있는 할 일과 일정에 자동으로 붙는 알림이에요. 항목마다 따로 바꿀 수 있고, 최대 5개까지 추가할 수 있어요.</AppText>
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
          이미 지난 알림은 건너뛰어요. 예를 들어 마감이 1시간 뒤인데 2시간 전 알림이 있으면 그 알림만 생략돼요.
        </AppText>
      </ScrollView>
    </Screen>
  );
}

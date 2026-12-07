import { useState } from 'react';
import { Alert, ScrollView, Switch, View } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { reminderOffsetLabel } from '@tarry/shared';
import { useAuth, useCoreStatus, useMockControls, useProfile, useReminders, useSubscription } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Badge, Banner, Button, Card, ListRow, PressableScale, Screen, ScreenHeader, SectionTitle, Separator, TextField } from '@/ui/primitives';
import { AgentAvatar } from '@/ui/DogAvatar';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { GoogleCalendarsSection } from '@/features/settings/GoogleCalendarsSection';
import { subscriptionLabel } from '@/features/settings/subscription';
import { haptic } from '@/native/haptics';
import { resetAppState } from '@/state/app';

export default function SettingsTab() {
  const t = useTheme();
  const toast = useToast();
  const { session, signOut } = useAuth();
  const { agent, deleteAccount } = useProfile();
  const core = useCoreStatus();
  const reminders = useReminders();
  const sub = useSubscription();
  const mock = useMockControls();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirmSignOut = () =>
    Alert.alert('로그아웃할까요?', undefined, [
      { text: '취소', style: 'cancel' },
      {
        text: '로그아웃',
        style: 'destructive',
        onPress: async () => {
          resetAppState();
          await signOut();
        },
      },
    ]);

  const doDelete = async () => {
    setBusy(true);
    setError(null);
    const res = await deleteAccount(password);
    setBusy(false);
    if (!res.ok) {
      haptic.error();
      return setError(res.error);
    }
    setDeleteOpen(false);
    resetAppState();
    toast.show({ message: '계정을 삭제했어요' });
  };

  const subInfo = subscriptionLabel(sub);

  return (
    <Screen testID="settings-screen">
      <ScreenHeader title="설정" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xxxl }}>
        <PressableScale testID="profile-card" accessibilityRole="button" accessibilityLabel="프로필 수정" onPress={() => router.push('/profile')}>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
            <AgentAvatar presetId={agent.preset_id} imageUrl={agent.image_url} size={56} />
            <View style={{ flex: 1 }}>
              <AppText variant="h4">{agent.name}</AppText>
              <AppText variant="caption" tone="muted">
                {session?.email}
              </AppText>
            </View>
            <AppText variant="label" tone="primary" weight="semibold">
              프로필 수정
            </AppText>
          </Card>
        </PressableScale>

        <SectionTitle>연결</SectionTitle>
        <Card padded={false}>
          <ListRow
            icon="laptop-outline"
            title="기기 관리"
            subtitle={core.hasCore ? `Core PC: ${core.coreName} · ${core.online ? '온라인' : '오프라인'}` : 'Core PC 없음'}
            onPress={() => router.push('/devices')}
            testID="open-devices"
          />
          <Separator />
          <ListRow icon="sparkles-outline" title="기억" subtitle="태리가 기억하는 것 보기·지우기" onPress={() => router.push('/memory')} testID="open-memory" />
        </Card>

        <GoogleCalendarsSection />

        <SectionTitle>알림</SectionTitle>
        <Card padded={false}>
          <ListRow
            icon="notifications-outline"
            title="기본 알림 시간"
            subtitle={reminders.defaults.length ? reminders.defaults.map(reminderOffsetLabel).join(', ') : '알림 없음'}
            onPress={() => router.push('/reminder-settings')}
            testID="open-reminders"
          />
        </Card>

        <SectionTitle>구독</SectionTitle>
        <Card padded={false}>
          <ListRow icon="ribbon-outline" title="구독 상태" subtitle={subInfo.detail} right={<Badge text={subInfo.label} tone={subInfo.tone} />} testID="subscription-row" />
        </Card>

        {mock ? (
          <>
            <SectionTitle>개발용 (목업)</SectionTitle>
            <Card padded={false}>
              <ListRow
                icon="power-outline"
                title="PC 오프라인 시뮬레이션"
                subtitle="켜면 요청이 대기열에 쌓이고, 끄면 순서대로 처리돼요"
                right={<Switch value={!core.online} onValueChange={(off) => mock.setCoreOnline(!off)} trackColor={{ true: t.colors.primary }} testID="simulate-offline" accessibilityLabel="PC 오프라인 시뮬레이션" />}
              />
            </Card>
          </>
        ) : null}

        <SectionTitle>계정</SectionTitle>
        <Card padded={false}>
          <ListRow icon="log-out-outline" title="로그아웃" onPress={confirmSignOut} testID="sign-out" />
          <Separator />
          <ListRow icon="trash-outline" title="계정 삭제" subtitle="모든 데이터가 영구적으로 지워져요" tone="danger" onPress={() => setDeleteOpen(true)} testID="delete-account" />
        </Card>

        <AppText variant="caption" tone="muted" style={{ textAlign: 'center', marginTop: t.spacing.xl }}>
          Tarry {Constants.expoConfig?.version ?? ''}
        </AppText>
      </ScrollView>

      <Sheet
        visible={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="계정을 삭제할까요?"
        footer={<Button label="영구 삭제" variant="danger" onPress={doDelete} loading={busy} disabled={!password} testID="confirm-delete-account" />}
      >
        <View style={{ gap: t.spacing.md, paddingBottom: t.spacing.md }}>
          <Banner tone="danger" icon="warning" text="채팅, 할 일, 북마크, 일정, 연결된 기기가 모두 지워지고 되돌릴 수 없어요. Core PC의 기억은 PC에서 따로 지워야 해요." />
          <TextField label="비밀번호 확인" value={password} onChangeText={setPassword} secureTextEntry error={error} placeholder="현재 비밀번호" testID="delete-password" />
        </View>
      </Sheet>
    </Screen>
  );
}

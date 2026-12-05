import { Alert, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import type { Device } from '@tarry/shared';
import { useDevices } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Badge, Banner, Button, Card, Icon, IconButton, Screen, ScreenHeader, SectionTitle, Separator } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';
import { formatAgo } from '@/lib/format';
import { haptic } from '@/native/haptics';

const PLATFORM_LABEL: Record<string, string> = { macos: 'macOS', windows: 'Windows', ios: 'iOS', android: 'Android' };

/** PRD 4.3: connected devices; PRD 4.2/8.5: Core PC force release. */
export default function DevicesScreen() {
  const t = useTheme();
  const toast = useToast();
  const { devices, thisDeviceId, revokeDevice, paired } = useDevices();
  const core = devices.find((d) => d.is_core && !d.revoked_at);

  const confirmRevoke = (d: Device) =>
    Alert.alert(`"${d.name}" 연결을 해제할까요?`, '해제된 기기는 다시 연결하기 전까지 이 계정의 요청을 보낼 수 없어요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '해제',
        style: 'destructive',
        onPress: async () => {
          const res = await revokeDevice(d.id);
          if (res.ok) {
            haptic.warning();
            toast.show({ message: '기기 연결을 해제했어요' });
          } else toast.show({ message: res.error, tone: 'danger' });
        },
      },
    ]);

  return (
    <Screen edges={['top', 'bottom']} testID="devices-screen">
      <ScreenHeader title="기기 관리" left={<IconButton name="chevron-back" label="뒤로" onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: t.spacing.lg, paddingBottom: t.spacing.xxxl }}>
        {!paired ? <Banner tone="warning" icon="link-outline" text="이 폰은 아직 PC와 연결되지 않았어요" action={<Button label="연결" size="sm" fullWidth={false} onPress={() => router.push('/pair')} testID="pair-now" />} /> : null}

        <SectionTitle>연결된 기기</SectionTitle>
        <Card padded={false}>
          {devices.map((d, i) => (
            <View key={d.id}>
              {i > 0 ? <Separator /> : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: t.spacing.lg }} testID={`device-${d.id}`}>
                <View style={{ width: 40, height: 40, borderRadius: t.radius.md, backgroundColor: t.colors.primarySubtle, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={d.type === 'pc' ? 'laptop-outline' : 'phone-portrait-outline'} size={22} color={t.colors.primary} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <AppText weight="semibold">{d.name}</AppText>
                    {d.is_core ? <Badge text="Core" tone="info" /> : null}
                    {d.id === thisDeviceId ? <Badge text="이 기기" tone="success" /> : null}
                  </View>
                  <AppText variant="caption" tone="muted">
                    {d.platform ? PLATFORM_LABEL[d.platform] : ''}
                    {d.last_seen_at && d.type === 'pc' ? ` · 마지막 확인 ${formatAgo(d.last_seen_at)}` : ''}
                  </AppText>
                </View>
                {!d.is_core && d.id !== thisDeviceId ? <IconButton name="close-circle-outline" label={`${d.name} 연결 해제`} color={t.tones.danger.solid} onPress={() => confirmRevoke(d)} testID={`revoke-${d.id}`} /> : null}
              </View>
            </View>
          ))}
        </Card>

        <SectionTitle>Core PC</SectionTitle>
        {core ? (
          <Card style={{ gap: t.spacing.md }}>
            <AppText variant="label" tone="muted">
              {core.name}이(가) 고장 나거나 꺼낼 수 없다면, 이 폰에서 재인증 후 강제로 해제할 수 있어요. 해제된 PC는 다시 켜져도 요청을 받지 못해요.
            </AppText>
            <Button label="Core PC 강제 해제" variant="danger" icon="power-outline" onPress={() => router.push('/force-release')} testID="open-force-release" />
          </Card>
        ) : (
          <Card>
            <AppText tone="muted">등록된 Core PC가 없어요. 새 PC에 Tarry를 설치하고 Core로 등록해 주세요.</AppText>
          </Card>
        )}
      </ScrollView>
    </Screen>
  );
}

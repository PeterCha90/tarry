import { Alert, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import type { Device } from '@tarry/shared';
import { useTr } from '@/i18n';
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
  const tr = useTr();
  const toast = useToast();
  const { devices, thisDeviceId, revokeDevice, paired } = useDevices();
  const core = devices.find((d) => d.is_core && !d.revoked_at);

  const confirmRevoke = (d: Device) =>
    Alert.alert(tr('devices.revokeTitle', { name: d.name }), tr('devices.revokeBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('devices.revoke'),
        style: 'destructive',
        onPress: async () => {
          const res = await revokeDevice(d.id);
          if (res.ok) {
            haptic.warning();
            toast.show({ message: tr('devices.revoked') });
          } else toast.show({ message: res.error, tone: 'danger' });
        },
      },
    ]);

  return (
    <Screen edges={['top', 'bottom']} testID="devices-screen">
      <ScreenHeader title={tr('devices.title')} left={<IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: t.spacing.lg, paddingBottom: t.spacing.xxxl }}>
        {!paired ? <Banner tone="warning" icon="link-outline" text={tr('devices.notPaired')} action={<Button label={tr('devices.connect')} size="sm" fullWidth={false} onPress={() => router.push('/pair')} testID="pair-now" />} /> : null}

        <SectionTitle>{tr('devices.connected')}</SectionTitle>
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
                    {d.id === thisDeviceId ? <Badge text={tr('devices.thisDevice')} tone="success" /> : null}
                  </View>
                  <AppText variant="caption" tone="muted">
                    {d.platform ? PLATFORM_LABEL[d.platform] : ''}
                    {d.last_seen_at && d.type === 'pc' ? tr('devices.lastSeen', { when: formatAgo(d.last_seen_at) }) : ''}
                  </AppText>
                </View>
                {!d.is_core && d.id !== thisDeviceId ? <IconButton name="close-circle-outline" label={tr('devices.revokeLabel', { name: d.name })} color={t.tones.danger.solid} onPress={() => confirmRevoke(d)} testID={`revoke-${d.id}`} /> : null}
              </View>
            </View>
          ))}
        </Card>

        <SectionTitle>Core PC</SectionTitle>
        {core ? (
          <Card style={{ gap: t.spacing.md }}>
            <AppText variant="label" tone="muted">
              {tr('devices.forceBody', { name: core.name })}
            </AppText>
            <Button label={tr('devices.forceButton')} variant="danger" icon="power-outline" onPress={() => router.push('/force-release')} testID="open-force-release" />
          </Card>
        ) : (
          <Card>
            <AppText tone="muted">{tr('devices.noCore')}</AppText>
          </Card>
        )}
      </ScrollView>
    </Screen>
  );
}

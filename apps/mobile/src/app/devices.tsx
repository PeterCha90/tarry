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
import { resetAppState } from '@/state/app';

const PLATFORM_LABEL: Record<string, string> = { macos: 'macOS', windows: 'Windows', ios: 'iOS', android: 'Android' };

/** The account's devices. Any of them, this phone included, can be signed out. */
export default function DevicesScreen() {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const { devices, thisDeviceId, registration, signOutDevice, ensureRegistered } = useDevices();

  const confirmSignOut = (d: Device) =>
    Alert.alert(tr('devices.signOutTitle', { name: d.name }), tr('devices.signOutBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('devices.signOut'),
        style: 'destructive',
        onPress: async () => {
          const mine = d.id === thisDeviceId;
          const res = await signOutDevice(d.id);
          if (!res.ok) return toast.show({ message: res.error, tone: 'danger' });
          // signing out this phone ends the session here too: nothing of it may carry over to the next account
          if (mine) resetAppState();
          haptic.warning();
          toast.show({ message: tr('devices.signedOut') });
        },
      },
    ]);

  return (
    <Screen edges={['top', 'bottom']} testID="devices-screen">
      <ScreenHeader title={tr('devices.title')} left={<IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: t.spacing.lg, paddingBottom: t.spacing.xxxl }}>
        {registration === 'limit' ? (
          <View testID="device-limit" style={{ gap: t.spacing.sm }}>
            <AppText variant="h4">{tr('devices.limitTitle')}</AppText>
            <Banner
              tone="warning"
              icon="warning-outline"
              text={tr('devices.limitBody')}
              action={<Button label={tr('devices.retry')} size="sm" fullWidth={false} onPress={() => void ensureRegistered()} testID="register-retry" />}
            />
          </View>
        ) : null}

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
                    {d.id === thisDeviceId ? <Badge text={tr('devices.thisDevice')} tone="success" /> : null}
                  </View>
                  <AppText variant="caption" tone="muted">
                    {d.platform ? PLATFORM_LABEL[d.platform] : ''}
                    {d.last_seen_at && d.type === 'pc' ? tr('devices.lastSeen', { when: formatAgo(d.last_seen_at) }) : ''}
                  </AppText>
                </View>
                <IconButton name="log-out-outline" label={`${d.name} ${tr('devices.signOut')}`} color={t.tones.danger.solid} onPress={() => confirmSignOut(d)} testID={`sign-out-${d.id}`} />
              </View>
            </View>
          ))}
        </Card>
      </ScrollView>
    </Screen>
  );
}

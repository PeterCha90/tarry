import { useState } from 'react';
import { Alert, ScrollView, Switch, View } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { agentName, useTr } from '@/i18n';
import { useAuth, useCoreStatus, useMockControls, useProfile, useReminders, useSubscription } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, type IconName, Badge, Banner, Button, Card, Icon, ListRow, PressableScale, Screen, ScreenHeader, SectionTitle, Separator, TextField } from '@/ui/primitives';
import { AgentAvatar } from '@/ui/DogAvatar';
import { Sheet } from '@/ui/Sheet';
import { EngineSheet } from '@/features/chat/EngineSheet';
import { engineLabel } from '@/lib/engines';
import { useToast } from '@/ui/Toast';
import { GoogleCalendarsSection } from '@/features/settings/GoogleCalendarsSection';
import { subscriptionLabel } from '@/features/settings/subscription';
import { haptic } from '@/native/haptics';
import { resetAppState } from '@/state/app';
import { reminderOffsetLabel } from '@/i18n/sharedText';
import { useLanguage } from '@/i18n/language';
import type { Language } from '@/i18n';
import { useThemePref, type ThemePref } from '@/theme';

const THEME_OPTIONS = [
  { pref: 'system', icon: 'phone-portrait-outline', labelKey: 'settings.themeSystem' },
  { pref: 'light', icon: 'sunny-outline', labelKey: 'settings.themeLight' },
  { pref: 'dark', icon: 'moon-outline', labelKey: 'settings.themeDark' },
] as const satisfies readonly { pref: ThemePref; icon: IconName; labelKey: string }[];

export default function SettingsTab() {
  const t = useTheme();
  const tr = useTr();
  const { language, setLanguage } = useLanguage();
  const { pref: themePref, setPref: setThemePref } = useThemePref();
  const toast = useToast();
  const { session, signOut } = useAuth();
  const { agent, deleteAccount } = useProfile();
  const core = useCoreStatus();
  const reminders = useReminders();
  const sub = useSubscription();
  const mock = useMockControls();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [engineOpen, setEngineOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirmSignOut = () =>
    Alert.alert(tr('settings.signOutConfirm'), undefined, [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('settings.signOut'),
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
    toast.show({ message: tr('settings.accountDeleted') });
  };

  const subInfo = subscriptionLabel(sub);

  return (
    <Screen testID="settings-screen">
      <ScreenHeader title={tr('settings.title')} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xxxl }}>
        <PressableScale testID="profile-card" accessibilityRole="button" accessibilityLabel={tr('settings.editProfile')} onPress={() => router.push('/profile')}>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
            <AgentAvatar presetId={agent.preset_id} imageUrl={agent.image_url} size={56} />
            <View style={{ flex: 1 }}>
              <AppText variant="h4">{agentName(agent.name)}</AppText>
              <AppText variant="caption" tone="muted">
                {session?.email}
              </AppText>
            </View>
            <AppText variant="label" tone="primary" weight="semibold">
              {tr('settings.editProfile')}
            </AppText>
          </Card>
        </PressableScale>

        <SectionTitle>{tr('settings.connection')}</SectionTitle>
        <Card padded={false}>
          <ListRow
            icon="laptop-outline"
            title={tr('settings.devices')}
            subtitle={core.hasCore ? tr('settings.corePc', { name: core.coreName, status: core.online ? tr('settings.online') : tr('settings.offline') }) : tr('settings.noCore')}
            onPress={() => router.push('/devices')}
            testID="open-devices"
          />
          <Separator />
          <ListRow icon="hardware-chip-outline" title={tr('settings.engine')} subtitle={engineLabel(core.engine)} onPress={() => setEngineOpen(true)} testID="open-engine" />
          <Separator />
          <ListRow icon="sparkles-outline" title={tr('settings.memory')} subtitle={tr('settings.memorySubtitle')} onPress={() => router.push('/memory')} testID="open-memory" />
        </Card>

        <SectionTitle>{tr('settings.languageSection')}</SectionTitle>
        <Card padded={false}>
          {(['ko', 'en'] as const satisfies readonly Language[]).map((lang, i) => (
            <View key={lang}>
              {i > 0 ? <Separator /> : null}
              <ListRow
                icon={lang === 'ko' ? 'language-outline' : 'globe-outline'}
                title={lang === 'ko' ? tr('settings.languageKo') : tr('settings.languageEn')}
                right={language === lang ? <Icon name="checkmark-circle" size={22} color={t.colors.primary} /> : undefined}
                onPress={() => {
                  haptic.tap();
                  void setLanguage(lang);
                }}
                testID={`language-${lang}`}
              />
            </View>
          ))}
        </Card>

        <SectionTitle>{tr('settings.themeSection')}</SectionTitle>
        <Card padded={false}>
          {THEME_OPTIONS.map(({ pref, icon, labelKey }, i) => (
            <View key={pref}>
              {i > 0 ? <Separator /> : null}
              <ListRow
                icon={icon}
                title={tr(labelKey)}
                right={themePref === pref ? <Icon name="checkmark-circle" size={22} color={t.colors.primary} /> : undefined}
                onPress={() => {
                  haptic.tap();
                  void setThemePref(pref);
                }}
                testID={`theme-${pref}`}
              />
            </View>
          ))}
        </Card>

        <GoogleCalendarsSection />

        <SectionTitle>{tr('settings.notifications')}</SectionTitle>
        <Card padded={false}>
          <ListRow
            icon="notifications-outline"
            title={tr('settings.defaultReminders')}
            subtitle={reminders.defaults.length ? reminders.defaults.map(reminderOffsetLabel).join(', ') : tr('reminders.none')}
            onPress={() => router.push('/reminder-settings')}
            testID="open-reminders"
          />
        </Card>

        <SectionTitle>{tr('settings.subscription')}</SectionTitle>
        <Card padded={false}>
          <ListRow icon="ribbon-outline" title={tr('settings.subscriptionStatus')} subtitle={subInfo.detail} right={<Badge text={subInfo.label} tone={subInfo.tone} />} testID="subscription-row" />
        </Card>

        {mock ? (
          <>
            <SectionTitle>{tr('settings.dev')}</SectionTitle>
            <Card padded={false}>
              <ListRow
                icon="power-outline"
                title={tr('settings.simulateOffline')}
                subtitle={tr('settings.simulateOfflineHint')}
                right={<Switch value={!core.online} onValueChange={(off) => mock.setCoreOnline(!off)} trackColor={{ true: t.colors.primary }} testID="simulate-offline" accessibilityLabel={tr('settings.simulateOffline')} />}
              />
            </Card>
          </>
        ) : null}

        <SectionTitle>{tr('settings.account')}</SectionTitle>
        <Card padded={false}>
          <ListRow icon="log-out-outline" title={tr('settings.signOut')} onPress={confirmSignOut} testID="sign-out" />
          <Separator />
          <ListRow icon="trash-outline" title={tr('settings.deleteAccount')} subtitle={tr('settings.deleteAccountHint')} tone="danger" onPress={() => setDeleteOpen(true)} testID="delete-account" />
        </Card>

        <AppText variant="caption" tone="muted" style={{ textAlign: 'center', marginTop: t.spacing.xl }}>
          Tarry {Constants.expoConfig?.version ?? ''}
        </AppText>
      </ScrollView>

      <EngineSheet visible={engineOpen} onClose={() => setEngineOpen(false)} />

      <Sheet
        visible={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={tr('settings.deleteTitle')}
        footer={<Button label={tr('settings.deleteForever')} variant="danger" onPress={doDelete} loading={busy} disabled={!password} testID="confirm-delete-account" />}
      >
        <View style={{ gap: t.spacing.md, paddingBottom: t.spacing.md }}>
          <Banner tone="danger" icon="warning" text={tr('settings.deleteWarning')} />
          <TextField label={tr('settings.confirmPassword')} value={password} onChangeText={setPassword} secureTextEntry error={error} placeholder={tr('settings.currentPassword')} testID="delete-password" />
        </View>
      </Sheet>
    </Screen>
  );
}

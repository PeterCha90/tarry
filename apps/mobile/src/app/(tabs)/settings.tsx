import { useEffect, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { agentName, useTr } from '@/i18n';
import { useAuth, useCoreStatus, useDevices, useProfile, useReminders } from '@/data/hooks';
import { usePorts } from '@/data/provider';
import type { StorageUsage } from '@/data/ports';
import { formatStorageSize } from '@/lib/format';
import { useTheme } from '@/theme';
import { AppText, Banner, Button, Card, ListRow, PressableScale, Screen, ScreenHeader, SectionTitle, Separator, TextField } from '@/ui/primitives';
import { Segmented } from '@/ui/Segmented';
import { AgentAvatar } from '@/ui/DogAvatar';
import { Sheet } from '@/ui/Sheet';
import { EngineSheet } from '@/features/chat/EngineSheet';
import { engineLabel } from '@/lib/engines';
import { useToast } from '@/ui/Toast';
import { SkillsList } from '@/features/settings/SkillsList';
import { GoogleCalendarsSection } from '@/features/settings/GoogleCalendarsSection';
import { haptic } from '@/native/haptics';
import { resetAppState } from '@/state/app';
import { reminderOffsetLabel } from '@/i18n/sharedText';
import { useLanguage } from '@/i18n/language';
import type { Language } from '@/i18n';
import { useThemePref, type ThemePref } from '@/theme';
import { appUpdate, openStore, useUpdateState } from '@/features/update/appUpdate';

const THEME_OPTIONS = [
  { pref: 'system', labelKey: 'settings.themeSystem' },
  { pref: 'light', labelKey: 'settings.themeLight' },
  { pref: 'dark', labelKey: 'settings.themeDark' },
] as const satisfies readonly { pref: ThemePref; labelKey: string }[];

/** The policy on the homepage, in the app's language (Apple 5.1.1 wants it reachable inside the app). */
const PRIVACY_URL: Record<Language, string> = { ko: 'https://tarry.here/privacy', en: 'https://tarry.here/en/privacy' };

const LANGUAGE_OPTIONS = [
  { lang: 'ko', labelKey: 'settings.languageKo' },
  { lang: 'en', labelKey: 'settings.languageEn' },
] as const satisfies readonly { lang: Language; labelKey: string }[];

/** What the account keeps on the server, asked again each time the tab comes to the front. null = not known. */
function useStorageUsage(): StorageUsage | null {
  const { storage } = usePorts();
  const focused = useIsFocused();
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  useEffect(() => {
    if (!focused) return;
    let current = true;
    storage.usage().then(
      (res) => current && setUsage(res.ok ? res.value : null),
      () => current && setUsage(null),
    );
    return () => {
      current = false;
    };
  }, [focused, storage]);
  return usage;
}

export default function SettingsTab() {
  const t = useTheme();
  const tr = useTr();
  const { language, setLanguage } = useLanguage();
  const { pref: themePref, setPref: setThemePref } = useThemePref();
  const toast = useToast();
  const { session, signOut } = useAuth();
  const { agent, deleteAccount } = useProfile();
  const core = useCoreStatus();
  const ai = core.aiEnabled;
  const { devices } = useDevices();
  // 0 = the list has not been read (an account always has this phone): say nothing then
  const deviceCount = devices.filter((d) => !d.revoked_at).length;
  const usage = useStorageUsage();
  const reminders = useReminders();
  const update = useUpdateState();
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

  // an update that is known opens the store; otherwise a tap asks the store again
  const onVersionPress = async () => {
    const found = update.available ?? (await appUpdate.check(true)).available;
    if (!found) return toast.show({ message: tr(appUpdate.state.getSnapshot().status === 'ok' ? 'settings.versionLatest' : 'settings.versionCheckFailed') });
    if (!(await openStore(found))) toast.show({ message: tr('update.storeFailed'), tone: 'warning' });
  };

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

  return (
    <Screen testID="settings-screen">
      <ScreenHeader title={tr('settings.title')} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xxxl }}>
        <PressableScale testID="profile-card" accessibilityRole="button" accessibilityLabel={tr('settings.editProfile')} onPress={() => router.push('/profile')}>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
            <AgentAvatar presetId={agent.preset_id} size={56} />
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
            subtitle={deviceCount > 0 ? tr('settings.devicesCount', { count: deviceCount }) : undefined}
            onPress={() => router.push('/devices')}
            testID="open-devices"
          />
          {usage ? (
            <>
              <Separator />
              <ListRow icon="cloud-outline" title={tr('storage.usage', { used: formatStorageSize(usage.usedBytes), quota: formatStorageSize(usage.quotaBytes) })} />
            </>
          ) : null}
          {ai ? (
            <>
              <Separator />
              <ListRow icon="hardware-chip-outline" title={tr('settings.engine')} subtitle={engineLabel(core.engine)} onPress={() => setEngineOpen(true)} testID="open-engine" />
              <Separator />
              <ListRow icon="sparkles-outline" title={tr('settings.memory')} subtitle={tr('settings.memorySubtitle')} onPress={() => router.push('/memory')} testID="open-memory" />
            </>
          ) : null}
        </Card>
        {ai === false ? (
          <AppText variant="caption" tone="muted" style={{ marginTop: t.spacing.sm, marginLeft: t.spacing.xs }}>
            {tr('settings.aiHint')}
          </AppText>
        ) : null}

        <SectionTitle>{tr('settings.languageSection')}</SectionTitle>
        <Segmented<Language>
          label={tr('settings.languageSection')}
          value={language}
          onChange={(lang) => void setLanguage(lang)}
          items={LANGUAGE_OPTIONS.map(({ lang, labelKey }) => ({ id: lang, label: tr(labelKey), testID: `language-${lang}` }))}
        />

        <SectionTitle>{tr('settings.themeSection')}</SectionTitle>
        <Segmented<ThemePref>
          label={tr('settings.themeSection')}
          value={themePref}
          onChange={(pref) => void setThemePref(pref)}
          items={THEME_OPTIONS.map(({ pref, labelKey }) => ({ id: pref, label: tr(labelKey), testID: `theme-${pref}` }))}
        />

        <GoogleCalendarsSection />

        {ai ? <SkillsList catalog={core.agentCatalog} /> : null}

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

        <View style={{ marginTop: t.spacing.xl }}>
          <Card padded={false}>
            <ListRow icon="heart-outline" title={tr('settings.supportRow')} subtitle={tr('settings.supportRowHint')} onPress={() => router.push('/support')} testID="open-support" />
          </Card>
        </View>

        <SectionTitle>{tr('settings.account')}</SectionTitle>
        <Card padded={false}>
          <ListRow icon="log-out-outline" title={tr('settings.signOut')} onPress={confirmSignOut} testID="sign-out" />
          <Separator />
          <ListRow icon="trash-outline" title={tr('settings.deleteAccount')} subtitle={tr('settings.deleteAccountHint')} tone="danger" onPress={() => setDeleteOpen(true)} testID="delete-account" />
        </Card>

        <View style={{ marginTop: t.spacing.xl }}>
          <Card padded={false}>
            <ListRow
              icon="arrow-up-circle-outline"
              title={tr('settings.version', { version: update.current })}
              subtitle={
                update.available ? tr('settings.versionAvailable', { version: update.available.version })
                : update.status === 'ok' ? tr('settings.versionLatest')
                : tr('settings.versionCheck')
              }
              onPress={onVersionPress}
              testID="app-version"
            />
            <Separator />
            <ListRow
              icon="shield-checkmark-outline"
              title={tr('settings.privacyPolicy')}
              onPress={() => void WebBrowser.openBrowserAsync(PRIVACY_URL[language], { controlsColor: t.colors.primary })}
              testID="open-privacy"
            />
          </Card>
        </View>
      </ScrollView>

      {ai ? <EngineSheet visible={engineOpen} onClose={() => setEngineOpen(false)} /> : null}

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

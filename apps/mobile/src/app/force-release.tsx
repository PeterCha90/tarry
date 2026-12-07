import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { useTr } from '@/i18n';
import { useDevices } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Banner, Button, Icon, IconButton, Screen, ScreenHeader, TextField } from '@/ui/primitives';
import { CodeInput } from '@/ui/CodeInput';
import { haptic } from '@/native/haptics';
import { USE_MOCK as MOCK } from '@/data/env';

type Step = 'password' | 'code' | 'done';

/**
 * PRD 4.2 / 8.5: force release of a broken Core PC. Re-authentication is required:
 * (1) password, (2) the code emailed to the account, then the release runs.
 */
export default function ForceRelease() {
  const t = useTheme();
  const tr = useTr();
  const { devices, requestForceReleaseCode, forceReleaseCore } = useDevices();
  const coreName = devices.find((d) => d.is_core && !d.revoked_at)?.name;
  const [step, setStep] = useState<Step>('password');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name] = useState(coreName ?? 'Core PC');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  const sendCode = async () => {
    setBusy(true);
    setError(null);
    const res = await requestForceReleaseCode(password);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setStep('code');
    setCooldown(30);
  };

  const release = async (value = code) => {
    if (busy || value.length !== 6) return;
    setBusy(true);
    setError(null);
    const res = await forceReleaseCore({ emailCode: value });
    setBusy(false);
    if (!res.ok) {
      haptic.error();
      setCode('');
      return setError(res.error);
    }
    haptic.success();
    setStep('done');
  };

  return (
    <Screen edges={['top', 'bottom']} testID="force-release-screen">
      <ScreenHeader title={tr('force.title')} left={step !== 'done' ? <IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} /> : undefined} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.lg }} keyboardShouldPersistTaps="handled">
          {step === 'password' ? (
            <>
              <Banner tone="danger" icon="warning" text={tr('force.warning', { name })} />
              <AppText tone="muted">{tr('force.step1')}</AppText>
              <TextField label={tr('force.password')} icon="lock-closed-outline" value={password} onChangeText={setPassword} secureTextEntry autoFocus error={error} returnKeyType="next" onSubmitEditing={sendCode} testID="force-password" />
              <Button label={tr('force.sendCode')} onPress={sendCode} loading={busy} disabled={password.length === 0} testID="send-release-code" />
            </>
          ) : null}

          {step === 'code' ? (
            <>
              <AppText tone="muted">{tr('force.step2')}</AppText>
              <CodeInput
                value={code}
                onChange={(v) => {
                  setCode(v);
                  setError(null);
                }}
                autoFocus
                error={!!error}
                testID="force-code"
              />
              {error ? (
                <AppText variant="caption" tone="danger" style={{ textAlign: 'center' }}>
                  {error}
                </AppText>
              ) : null}
              {__DEV__ && MOCK ? (
                <AppText variant="caption" tone="muted" style={{ textAlign: 'center' }}>
                  {tr('auth.mockCode')}
                </AppText>
              ) : null}
              <Button label={tr('force.release')} variant="danger" onPress={() => release()} loading={busy} disabled={code.length !== 6} testID="confirm-release" />
              <Button label={cooldown > 0 ? tr('auth.resendCodeIn', { seconds: cooldown }) : tr('auth.resendCode')} variant="ghost" disabled={cooldown > 0 || busy} onPress={sendCode} />
            </>
          ) : null}

          {step === 'done' ? (
            <View style={{ alignItems: 'center', gap: t.spacing.md, paddingTop: t.spacing.xl }} testID="release-done">
              <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: t.tones.success.bg, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="checkmark" size={40} color={t.tones.success.solid} />
              </View>
              <AppText variant="h3">{tr('force.doneTitle')}</AppText>
              <AppText tone="muted" style={{ textAlign: 'center' }}>
                {tr('force.doneBody')}
              </AppText>
              <Button label={tr('common.confirm')} onPress={() => router.dismissTo('/settings')} testID="release-ok" />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

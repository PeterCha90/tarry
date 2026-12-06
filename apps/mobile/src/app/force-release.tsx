import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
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
      <ScreenHeader title="Core PC 강제 해제" left={step !== 'done' ? <IconButton name="chevron-back" label="뒤로" onPress={() => router.back()} /> : undefined} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.lg }} keyboardShouldPersistTaps="handled">
          {step === 'password' ? (
            <>
              <Banner tone="danger" icon="warning" text={`"${name}"의 연결을 강제로 끊어요. 해제된 PC는 다시 켜져도 요청을 받지 못하고, 이 계정의 토큰이 폐기돼요.`} />
              <AppText tone="muted">본인 확인을 위해 비밀번호를 입력하고, 이메일로 받은 인증 코드를 한 번 더 확인할게요. (1/2)</AppText>
              <TextField label="비밀번호" icon="lock-closed-outline" value={password} onChangeText={setPassword} secureTextEntry autoFocus error={error} returnKeyType="next" onSubmitEditing={sendCode} testID="force-password" />
              <Button label="인증 코드 보내기" onPress={sendCode} loading={busy} disabled={password.length === 0} testID="send-release-code" />
            </>
          ) : null}

          {step === 'code' ? (
            <>
              <AppText tone="muted">가입한 이메일로 6자리 인증 코드를 보냈어요. (2/2)</AppText>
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
                  목업 어댑터: 코드는 123456
                </AppText>
              ) : null}
              <Button label="강제 해제" variant="danger" onPress={() => release()} loading={busy} disabled={code.length !== 6} testID="confirm-release" />
              <Button label={cooldown > 0 ? `코드 다시 받기 (${cooldown}초)` : '코드 다시 받기'} variant="ghost" disabled={cooldown > 0 || busy} onPress={sendCode} />
            </>
          ) : null}

          {step === 'done' ? (
            <View style={{ alignItems: 'center', gap: t.spacing.md, paddingTop: t.spacing.xl }} testID="release-done">
              <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: t.tones.success.bg, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="checkmark" size={40} color={t.tones.success.solid} />
              </View>
              <AppText variant="h3">연결을 해제했어요</AppText>
              <AppText tone="muted" style={{ textAlign: 'center' }}>
                이제 새 PC에 Tarry를 설치하고 Core Device로 등록해 주세요. 기억 백업이 있다면 복구 키로 복원할 수 있어요.
              </AppText>
              <Button label="확인" onPress={() => router.dismissTo('/settings')} testID="release-ok" />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

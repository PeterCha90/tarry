import { useEffect, useState } from 'react';
import { Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTr } from '@/i18n';
import { useAuth } from '@/data/hooks';
import { AuthShell } from '@/features/auth/AuthShell';
import { AppText, Button, TextField } from '@/ui/primitives';
import { CodeInput } from '@/ui/CodeInput';
import { haptic } from '@/native/haptics';
import { USE_MOCK as MOCK } from '@/data/env';

const RESEND_SECONDS = 30;

/** Email one-time code: used after sign-up and as passwordless sign-in. */
export default function Otp() {
  const tr = useTr();
  const params = useLocalSearchParams<{ email?: string; signup?: string }>();
  const { requestEmailOtp, verifyEmailOtp } = useAuth();
  const isSignup = params.signup === '1';
  const [email, setEmail] = useState(params.email ?? '');
  const [sent, setSent] = useState(isSignup);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(isSignup ? RESEND_SECONDS : 0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  const send = async () => {
    setBusy(true);
    setError(null);
    const res = await requestEmailOtp(email);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setSent(true);
    setCooldown(RESEND_SECONDS);
  };

  const verify = async (value = code) => {
    if (busy || value.length !== 6) return;
    setBusy(true);
    setError(null);
    const res = await verifyEmailOtp(email, value);
    setBusy(false);
    if (!res.ok) {
      haptic.error();
      setCode('');
      return setError(res.error);
    }
    haptic.success();
  };

  return (
    <AuthShell
      title={sent ? tr('auth.checkMail') : tr('auth.signInWithCode')}
      subtitle={sent ? tr('auth.codeSentTo', { email }) : tr('auth.codeSubtitle')}
      footer={
        <Pressable accessibilityRole="link" onPress={() => router.back()} hitSlop={8}>
          <AppText tone="muted">{tr('auth.goBack')}</AppText>
        </Pressable>
      }
    >
      {sent ? (
        <>
          <CodeInput
            value={code}
            onChange={(v) => {
              setCode(v);
              setError(null);
              if (v.length === 6) void verify(v);
            }}
            autoFocus
            error={!!error}
            testID="otp-input"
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
          <Button label={tr('common.confirm')} onPress={() => verify()} loading={busy} disabled={code.length !== 6} testID="otp-verify" />
          <Button label={cooldown > 0 ? tr('auth.resendCodeIn', { seconds: cooldown }) : tr('auth.resendCode')} variant="ghost" disabled={cooldown > 0 || busy} onPress={send} />
        </>
      ) : (
        <>
          <TextField
            label={tr('auth.email')}
            icon="mail-outline"
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            autoCapitalize="none"
            keyboardType="email-address"
            error={error}
            returnKeyType="send"
            onSubmitEditing={send}
            testID="email-input"
          />
          <Button label={tr('auth.getCode')} onPress={send} loading={busy} disabled={!email} testID="otp-send" />
        </>
      )}
    </AuthShell>
  );
}

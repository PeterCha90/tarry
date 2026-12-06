import { useEffect, useState } from 'react';
import { Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/data/hooks';
import { AuthShell } from '@/features/auth/AuthShell';
import { AppText, Button, TextField } from '@/ui/primitives';
import { CodeInput } from '@/ui/CodeInput';
import { haptic } from '@/native/haptics';
import { USE_MOCK as MOCK } from '@/data/env';

const RESEND_SECONDS = 30;

/** Email one-time code: used after sign-up and as passwordless sign-in. */
export default function Otp() {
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
      title={sent ? '메일을 확인해 주세요' : '이메일 코드로 로그인'}
      subtitle={sent ? `${email} 으로 6자리 코드를 보냈어요` : '비밀번호 없이 이메일로 받은 코드로 들어와요'}
      footer={
        <Pressable accessibilityRole="link" onPress={() => router.back()} hitSlop={8}>
          <AppText tone="muted">뒤로 가기</AppText>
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
              목업 어댑터: 코드는 123456
            </AppText>
          ) : null}
          <Button label="확인" onPress={() => verify()} loading={busy} disabled={code.length !== 6} testID="otp-verify" />
          <Button label={cooldown > 0 ? `코드 다시 받기 (${cooldown}초)` : '코드 다시 받기'} variant="ghost" disabled={cooldown > 0 || busy} onPress={send} />
        </>
      ) : (
        <>
          <TextField
            label="이메일"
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
          <Button label="코드 받기" onPress={send} loading={busy} disabled={!email} testID="otp-send" />
        </>
      )}
    </AuthShell>
  );
}

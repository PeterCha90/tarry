import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, TextInput } from 'react-native';
import { router } from 'expo-router';
import { useAuth } from '@/data/hooks';
import { AuthShell } from '@/features/auth/AuthShell';
import { AppText, Button, Icon, TextField } from '@/ui/primitives';
import { useTheme } from '@/theme';
import { haptic } from '@/native/haptics';

export default function SignIn() {
  const t = useTheme();
  const { signInWithPassword } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pwRef = useRef<ComponentRef<typeof TextInput>>(null);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await signInWithPassword(email, password);
    setBusy(false);
    if (!res.ok) {
      haptic.error();
      setError(res.error);
    } else {
      haptic.success();
    }
  };

  return (
    <AuthShell
      title="다시 만나서 반가워요"
      subtitle="태리가 기다리고 있었어요"
      footer={
        <Pressable accessibilityRole="link" onPress={() => router.push('/sign-up')} hitSlop={8}>
          <AppText tone="muted">
            처음이세요? <AppText tone="primary" weight="semibold">회원가입</AppText>
          </AppText>
        </Pressable>
      }
    >
      <TextField
        label="이메일"
        icon="mail-outline"
        value={email}
        onChangeText={setEmail}
        placeholder="you@example.com"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="emailAddress"
        autoComplete="email"
        returnKeyType="next"
        onSubmitEditing={() => pwRef.current?.focus()}
        testID="email-input"
      />
      <TextField
        label="비밀번호"
        icon="lock-closed-outline"
        value={password}
        onChangeText={setPassword}
        placeholder="8자 이상"
        secureTextEntry={!showPw}
        textContentType="password"
        autoComplete="password"
        returnKeyType="go"
        onSubmitEditing={submit}
        testID="password-input"
        error={error}
        right={
          <Pressable accessibilityRole="button" accessibilityLabel={showPw ? '비밀번호 숨기기' : '비밀번호 보기'} onPress={() => setShowPw((v) => !v)} hitSlop={8}>
            <Icon name={showPw ? 'eye-off-outline' : 'eye-outline'} size={20} color={t.colors.textMuted} />
          </Pressable>
        }
      />
      <Button label="로그인" onPress={submit} loading={busy} disabled={!email || !password} testID="sign-in-button" />
      <Button label="이메일 코드로 로그인" variant="secondary" icon="keypad-outline" onPress={() => router.push({ pathname: '/otp', params: { email } })} />
    </AuthShell>
  );
}

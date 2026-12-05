import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, TextInput } from 'react-native';
import { router } from 'expo-router';
import { useAuth } from '@/data/hooks';
import { AuthShell } from '@/features/auth/AuthShell';
import { AppText, Button, TextField } from '@/ui/primitives';
import { haptic } from '@/native/haptics';

export default function SignUp() {
  const { signUp } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pwRef = useRef<ComponentRef<typeof TextInput>>(null);
  const confirmRef = useRef<ComponentRef<typeof TextInput>>(null);

  const mismatch = confirm.length > 0 && confirm !== password;

  const submit = async () => {
    if (busy) return;
    if (password.length < 8) return setError('비밀번호는 8자 이상이어야 해요');
    if (password !== confirm) return setError('비밀번호가 서로 달라요');
    setBusy(true);
    setError(null);
    const res = await signUp(email, password);
    setBusy(false);
    if (!res.ok) {
      haptic.error();
      return setError(res.error);
    }
    haptic.success();
    router.push({ pathname: '/otp', params: { email: email.trim(), signup: '1' } });
  };

  return (
    <AuthShell
      title="태리와 시작해요"
      subtitle="이메일로 간단히 가입할 수 있어요"
      footer={
        <Pressable accessibilityRole="link" onPress={() => router.back()} hitSlop={8}>
          <AppText tone="muted">
            이미 계정이 있나요? <AppText tone="primary" weight="semibold">로그인</AppText>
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
        secureTextEntry
        textContentType="newPassword"
        returnKeyType="next"
        onSubmitEditing={() => confirmRef.current?.focus()}
        testID="password-input"
      />
      <TextField
        label="비밀번호 확인"
        icon="checkmark-circle-outline"
        value={confirm}
        onChangeText={setConfirm}
        secureTextEntry
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={submit}
        error={mismatch ? '비밀번호가 서로 달라요' : error}
        testID="confirm-input"
      />
      <Button label="가입하고 코드 받기" onPress={submit} loading={busy} disabled={!email || !password || !confirm} testID="sign-up-button" />
    </AuthShell>
  );
}

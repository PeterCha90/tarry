import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, TextInput } from 'react-native';
import { router } from 'expo-router';
import { useTr } from '@/i18n';
import { useAuth } from '@/data/hooks';
import { AuthShell } from '@/features/auth/AuthShell';
import { SocialSignIn } from '@/features/auth/SocialSignIn';
import { AppText, Button, TextField } from '@/ui/primitives';
import { haptic } from '@/native/haptics';

export default function SignUp() {
  const tr = useTr();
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
    if (password.length < 8) return setError(tr('auth.passwordTooShort'));
    if (password !== confirm) return setError(tr('auth.passwordMismatch'));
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
      title={tr('auth.signUpTitle')}
      subtitle={tr('auth.signUpSubtitle')}
      footer={
        <Pressable accessibilityRole="link" onPress={() => router.back()} hitSlop={8}>
          <AppText tone="muted">
            {tr('auth.haveAccount')} <AppText tone="primary" weight="semibold">{tr('auth.signIn')}</AppText>
          </AppText>
        </Pressable>
      }
    >
      <TextField
        label={tr('auth.email')}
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
        label={tr('auth.password')}
        icon="lock-closed-outline"
        value={password}
        onChangeText={setPassword}
        placeholder={tr('auth.passwordHint')}
        secureTextEntry
        textContentType="newPassword"
        returnKeyType="next"
        onSubmitEditing={() => confirmRef.current?.focus()}
        testID="password-input"
      />
      <TextField
        label={tr('auth.confirmPassword')}
        icon="checkmark-circle-outline"
        value={confirm}
        onChangeText={setConfirm}
        secureTextEntry
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={submit}
        error={mismatch ? tr('auth.passwordMismatch') : error}
        testID="confirm-input"
      />
      <Button label={tr('auth.signUpAndGetCode')} onPress={submit} loading={busy} disabled={!email || !password || !confirm} testID="sign-up-button" />
      <SocialSignIn />
    </AuthShell>
  );
}

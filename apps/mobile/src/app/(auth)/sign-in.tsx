import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, TextInput } from 'react-native';
import { router } from 'expo-router';
import { useTr } from '@/i18n';
import { useAuth } from '@/data/hooks';
import { AuthShell } from '@/features/auth/AuthShell';
import { SocialSignIn } from '@/features/auth/SocialSignIn';
import { AppText, Button, Icon, TextField } from '@/ui/primitives';
import { useTheme } from '@/theme';
import { haptic } from '@/native/haptics';

export default function SignIn() {
  const t = useTheme();
  const tr = useTr();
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
      title={tr('auth.signInTitle')}
      subtitle={tr('auth.signInSubtitle')}
      footer={
        <Pressable accessibilityRole="link" onPress={() => router.push('/sign-up')} hitSlop={8}>
          <AppText tone="muted">
            {tr('auth.firstTime')} <AppText tone="primary" weight="semibold">{tr('auth.signUp')}</AppText>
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
        autoComplete="email"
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
        secureTextEntry={!showPw}
        textContentType="password"
        autoComplete="password"
        returnKeyType="go"
        onSubmitEditing={submit}
        testID="password-input"
        error={error}
        right={
          <Pressable accessibilityRole="button" accessibilityLabel={showPw ? tr('auth.hidePassword') : tr('auth.showPassword')} onPress={() => setShowPw((v) => !v)} hitSlop={8}>
            <Icon name={showPw ? 'eye-off-outline' : 'eye-outline'} size={20} color={t.colors.textMuted} />
          </Pressable>
        }
      />
      <Button label={tr('auth.signIn')} onPress={submit} loading={busy} disabled={!email || !password} testID="sign-in-button" />
      <Button label={tr('auth.signInWithCode')} variant="secondary" icon="keypad-outline" onPress={() => router.push({ pathname: '/otp', params: { email } })} />
      <SocialSignIn />
    </AuthShell>
  );
}

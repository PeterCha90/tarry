import { useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useTr } from '@/i18n';
import { useAuth } from '@/data/hooks';
import type { SignInProvider } from '@/data/ports';
import { useTheme } from '@/theme';
import { AppText, Icon, PressableScale } from '@/ui/primitives';
import { haptic } from '@/native/haptics';

/** Google's mark. Its four colours are fixed by Google's branding rules, in light and dark alike. */
function GoogleMark({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 18 18" accessible={false}>
      <Path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.874 2.684-6.615z" />
      <Path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" />
      <Path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" />
      <Path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" />
    </Svg>
  );
}

/**
 * "Continue with Google / Apple" under the email form. Both buttons are the same size and weight (Apple asks that
 * its button is never the lesser one); the colours are the ones each brand allows, not the app palette.
 */
export function SocialSignIn() {
  const t = useTheme();
  const tr = useTr();
  const { signInWithProvider } = useAuth();
  const [busy, setBusy] = useState<SignInProvider | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = async (provider: SignInProvider) => {
    if (busy) return;
    setBusy(provider);
    setError(null);
    const res = await signInWithProvider(provider);
    setBusy(null);
    if (!res.ok) {
      haptic.error();
      setError(res.error);
    } else if (!res.value.cancelled) {
      haptic.success();
    }
  };

  const looks = {
    google: t.isDark
      ? { bg: '#131314', fg: '#E3E3E3', border: '#8E918F' }
      : { bg: '#FFFFFF', fg: '#1F1F1F', border: '#747775' },
    apple: t.isDark ? { bg: '#FFFFFF', fg: '#000000', border: '#FFFFFF' } : { bg: '#000000', fg: '#FFFFFF', border: '#000000' },
  } as const;

  const button = (provider: SignInProvider) => {
    const look = looks[provider];
    const label = tr(provider === 'google' ? 'auth.continueWithGoogle' : 'auth.continueWithApple');
    return (
      <PressableScale
        key={provider}
        testID={`sign-in-${provider}`}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: busy !== null, busy: busy === provider }}
        disabled={busy !== null}
        haptics
        onPress={() => void start(provider)}
        style={[
          styles.button,
          { backgroundColor: look.bg, borderColor: look.border, borderRadius: t.radius.lg, opacity: busy !== null && busy !== provider ? 0.5 : 1 },
        ]}
      >
        {busy === provider ? (
          <ActivityIndicator color={look.fg} />
        ) : provider === 'google' ? (
          <GoogleMark />
        ) : (
          <Icon name="logo-apple" size={22} color={look.fg} style={styles.apple} />
        )}
        <AppText variant="h4" weight="semibold" style={{ color: look.fg }}>
          {label}
        </AppText>
      </PressableScale>
    );
  };

  // on an iPhone the Apple button leads; everywhere else Google does
  const order: SignInProvider[] = Platform.OS === 'ios' ? ['apple', 'google'] : ['google', 'apple'];

  return (
    <View style={{ gap: t.spacing.md }}>
      <View style={styles.divider}>
        <View style={[styles.line, { backgroundColor: t.colors.border }]} />
        <AppText variant="caption" tone="muted">
          {tr('auth.or')}
        </AppText>
        <View style={[styles.line, { backgroundColor: t.colors.border }]} />
      </View>
      {order.map(button)}
      {error ? (
        <View accessibilityLiveRegion="polite" accessibilityRole="alert">
          <AppText variant="caption" tone="danger" style={{ textAlign: 'center' }} testID="social-sign-in-error">
            {error}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // same box as the primary Button, so the three sign-in choices line up
  button: { minHeight: 52, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderWidth: 1 },
  // the glyph sits a little low in its em box
  apple: { marginTop: -2 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 2 },
  line: { flex: 1, height: StyleSheet.hairlineWidth },
});

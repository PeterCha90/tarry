import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useTr } from '@/i18n';
import { useAuth } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Button } from '@/ui/primitives';

/** Deep link target: `tarry://auth/callback?...` (magic link / OAuth return). */
export default function AuthCallback() {
  const t = useTheme();
  const tr = useTr();
  const url = Linking.useLinkingURL();
  const { handleAuthCallbackUrl } = useAuth();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    void handleAuthCallbackUrl(url).then((res) => {
      if (cancelled) return;
      if (res.ok) router.replace('/');
      else setError(res.error);
    });
    return () => {
      cancelled = true;
    };
  }, [url, handleAuthCallbackUrl]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32, backgroundColor: t.colors.bg }}>
      {error ? (
        <>
          <AppText variant="h3">{tr('auth.callbackFailed')}</AppText>
          <AppText tone="muted" style={{ textAlign: 'center' }}>
            {error}
          </AppText>
          <Button label={tr('auth.callbackBack')} onPress={() => router.replace('/')} fullWidth={false} />
        </>
      ) : (
        <>
          <ActivityIndicator color={t.colors.primary} />
          <AppText tone="muted">{tr('auth.callbackBusy')}</AppText>
        </>
      )}
    </View>
  );
}

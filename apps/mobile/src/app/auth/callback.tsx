import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useAuth } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Button } from '@/ui/primitives';

/** Deep link target: `tarry://auth/callback?...` (magic link / OAuth return). */
export default function AuthCallback() {
  const t = useTheme();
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
          <AppText variant="h3">로그인하지 못했어요</AppText>
          <AppText tone="muted" style={{ textAlign: 'center' }}>
            {error}
          </AppText>
          <Button label="처음으로" onPress={() => router.replace('/')} fullWidth={false} />
        </>
      ) : (
        <>
          <ActivityIndicator color={t.colors.primary} />
          <AppText tone="muted">로그인 중이에요...</AppText>
        </>
      )}
    </View>
  );
}

import '@/native/polyfills';
import { useEffect, useState } from 'react';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native';
import { TarryDataProvider, useAuth } from '@/data/hooks';
import { ThemeProvider, useTheme, bootstrapThemePref } from '@/theme';
import { ToastProvider } from '@/ui/Toast';
import { configureNotifications } from '@/native/push';
import { ClientEffects } from '@/native/ClientEffects';
import { AppIconEffect } from '@/native/AppIconEffect';
import { DEV_ROUTE } from '@/data/env';
import { useNotificationRouting } from '@/native/notificationRouting';
import { LanguageSync } from '@/i18n/LanguageSync';
import { bootstrapLanguage } from '@/i18n/language';
import { DevAnnoKit } from '@/dev/AnnoKit';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);
// the cached language (else the device language) applies before the first screen is drawn
void bootstrapLanguage();
configureNotifications();

function RootNavigator() {
  const t = useTheme();
  const { status } = useAuth();
  const signedIn = status === 'signedIn';
  useNotificationRouting(signedIn);

  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync().catch(() => undefined);
  }, [status]);

  // Dev only (screenshots): EXPO_PUBLIC_DEV_ROUTE=/todo jumps there after sign-in (ignored in release builds).
  useEffect(() => {
    if (signedIn && DEV_ROUTE) setTimeout(() => router.push(DEV_ROUTE as never), 600);
  }, [signedIn]);

  if (status === 'loading') return null;

  return (
    <>
      <StatusBar style={t.isDark ? 'light' : 'dark'} />
      <LanguageSync />
      <ClientEffects />
      <AppIconEffect />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.colors.bg }, animation: 'slide_from_right' }}>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="(auth)" options={{ animation: 'fade' }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
          <Stack.Screen name="pair" options={{ presentation: 'modal' }} />
          <Stack.Screen name="todo-edit" options={{ presentation: 'modal' }} />
          <Stack.Screen name="event-edit" options={{ presentation: 'modal' }} />
          <Stack.Screen name="memory" />
          <Stack.Screen name="devices" />
          <Stack.Screen name="profile" />
          <Stack.Screen name="reminder-settings" />
          <Stack.Screen name="force-release" />
          <Stack.Screen name="conversations" />
        </Stack.Protected>
        <Stack.Screen name="auth/callback" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  // the saved theme loads before the first frame; the splash stays up (hideAsync waits for RootNavigator)
  const [themeReady, setThemeReady] = useState(false);
  useEffect(() => {
    void bootstrapThemePref().finally(() => setThemeReady(true));
  }, []);
  if (!themeReady) return null;
  return (
    <DevAnnoKit>
      <GestureHandlerRootView style={styles.root}>
        <SafeAreaProvider>
          <ThemeProvider>
            <TarryDataProvider>
              <ToastProvider>
                <RootNavigator />
              </ToastProvider>
            </TarryDataProvider>
          </ThemeProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </DevAnnoKit>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });

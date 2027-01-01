import '@/native/polyfills';
import { useCallback, useEffect, useState } from 'react';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { LogBox, Platform, StyleSheet } from 'react-native';
import { TarryDataProvider, useAuth, useCoreStatus } from '@/data/hooks';
import { bootstrapCalendarView } from '@/features/calendar/viewPref';
import { bootstrapListPrefs } from '@/features/listPrefs';
import { ThemeProvider, useTheme, bootstrapThemePref } from '@/theme';
import { loadFonts } from '@/theme/fonts';
import { ToastProvider } from '@/ui/Toast';
import { ReceivingBanner } from '@/ui/ReceivingBanner';
import { LaunchSplash } from '@/ui/LaunchSplash';
import { configureNotifications } from '@/native/push';
import { ClientEffects } from '@/native/ClientEffects';
import { AppIconEffect } from '@/native/AppIconEffect';
import { UpdateNotice } from '@/features/update/UpdateNotice';
import { DEV_ROUTE } from '@/data/env';
import { useNotificationRouting } from '@/native/notificationRouting';
import { LanguageSync } from '@/i18n/LanguageSync';
import { bootstrapLanguage } from '@/i18n/language';
import { clearStaleLaunchSnapshot } from '@/native/launchSnapshot';
import { DevAnnoKit } from '@/dev/AnnoKit';
import { usePetOwner } from '@/state/app';

// the native splash is only the background colour; LaunchSplash hides it once its own frame is up
void SplashScreen.preventAutoHideAsync().catch(() => undefined);
// the cached language (else the device language) applies before the first screen is drawn
void bootstrapLanguage();
configureNotifications();
clearStaleLaunchSnapshot();
// Dev only (screenshots): with EXPO_PUBLIC_DEV_ROUTE set, keep dev warnings off the captured screens
if (DEV_ROUTE) LogBox.ignoreAllLogs(true);

/** On its own so that core status changes do not re-render the whole navigator. */
function NotificationRouting({ enabled }: { enabled: boolean }) {
  useNotificationRouting(enabled, useCoreStatus().aiEnabled);
  return null;
}

function RootNavigator() {
  const t = useTheme();
  const { status } = useAuth();
  const signedIn = status === 'signedIn';
  usePetOwner();

  const [splashDone, setSplashDone] = useState(false);
  const finishSplash = useCallback(() => setSplashDone(true), []);
  const splash = splashDone ? null : <LaunchSplash key="launch-splash" ready={status !== 'loading'} onDone={finishSplash} />;

  // Dev only (screenshots): EXPO_PUBLIC_DEV_ROUTE=/todo jumps there after sign-in (ignored in release builds).
  useEffect(() => {
    if (signedIn && DEV_ROUTE) setTimeout(() => router.push(DEV_ROUTE as never), 600);
  }, [signedIn]);

  // both branches return a fragment and the splash is keyed, so it is not remounted (and replayed) when loading ends
  if (status === 'loading') return <>{splash}</>;

  return (
    <>
      <StatusBar style={t.isDark ? 'light' : 'dark'} />
      <LanguageSync />
      <ClientEffects />
      <AppIconEffect />
      {/* waits for the launch screen: a sheet is a system modal and would open over it */}
      <UpdateNotice enabled={splashDone} />
      {/* react-native-screens owns the iOS status bar once a screen is up and defaults to 'auto' (the phone's
          theme, not ours), so the app theme is set on every screen; nested screens inherit it. */}
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: t.colors.bg },
          animation: 'slide_from_right',
          statusBarStyle: t.isDark ? 'light' : 'dark',
        }}
      >
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="(auth)" options={{ animation: 'fade' }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
          <Stack.Screen name="todo-edit" options={{ presentation: 'modal' }} />
          <Stack.Screen name="event-edit" options={{ presentation: 'modal' }} />
          <Stack.Screen name="memory" />
          <Stack.Screen name="devices" />
          <Stack.Screen name="support" />
          <Stack.Screen name="profile" />
          <Stack.Screen name="reminder-settings" />
          {/* drawer over the chat: the chat stays rendered underneath (blurred), the screen animates itself */}
          <Stack.Screen name="conversations" options={{ presentation: 'transparentModal', animation: 'none', gestureEnabled: false, contentStyle: { backgroundColor: 'transparent' } }} />
          {/* development only for now: it redirects home in a release build */}
          <Stack.Screen name="pet" />
        </Stack.Protected>
        <Stack.Screen name="auth/callback" />
        {/* development only: the puppy feasibility screen */}
        <Stack.Protected guard={__DEV__}>
          <Stack.Screen name="pet-spike" />
        </Stack.Protected>
      </Stack>
      <NotificationRouting enabled={signedIn} />
      {splash}
    </>
  );
}

export default function RootLayout() {
  // the saved theme and the fonts load before the first frame; the native splash stays up until LaunchSplash draws
  const [themeReady, setThemeReady] = useState(false);
  useEffect(() => {
    void Promise.all([bootstrapThemePref(), bootstrapCalendarView(), bootstrapListPrefs(), loadFonts()]).finally(() => setThemeReady(true));
  }, []);
  if (!themeReady) return null;
  return (
    <DevAnnoKit>
      <GestureHandlerRootView style={styles.root}>
        {/* Reports the keyboard's position every frame (the chat composer rides on it). iOS only: on Android it would
            stop the window resizing for the keyboard, which every other screen relies on. No preload, so the
            keyboard never flashes at launch. */}
        <KeyboardProvider enabled={Platform.OS === 'ios'} preload={false}>
          <SafeAreaProvider>
            <ThemeProvider>
              <TarryDataProvider>
                <ToastProvider>
                  <RootNavigator />
                  <ReceivingBanner />
                </ToastProvider>
              </TarryDataProvider>
            </ThemeProvider>
          </SafeAreaProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </DevAnnoKit>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });

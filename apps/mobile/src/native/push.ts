import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { t } from '@/i18n';

export type PushRegistration = (
  | { status: 'granted'; token: string }
  | { status: 'denied' }
  | { status: 'unavailable'; reason: string }
) & {
  /**
   * Set when an unregistration was still running after the wait. Once it settles it may have deleted this token:
   * register again then.
   */
  late?: Promise<void>;
};

/** Android channel the `send-reminders` edge function targets. */
export const REMINDER_CHANNEL_ID = 'reminders';

let configured = false;

/** SecureStore entry: this phone was to stop receiving pushes and has not managed to yet. */
export const PUSH_OFF_OWED_KEY = 'tarry.pushOffOwed';
/** The longest a registration waits for an unregistration that is still running. */
const UNREGISTER_WAIT_MS = 3000;

let turningOff: Promise<void> | null = null;

/**
 * Stops the phone itself from receiving pushes, for a sign-out: the server may still hold the token when it could not
 * be told. Never rejects. On iPhone this works offline. Android has to reach Firebase to delete its token, so a
 * failure is remembered and tried again (`retryOwedUnregister`, `registerForPush`).
 */
export function unregisterPush(): Promise<void> {
  turningOff ??= (async () => {
    await SecureStore.setItemAsync(PUSH_OFF_OWED_KEY, '1').catch(() => undefined);
    try {
      await Notifications.unregisterForNotificationsAsync();
      await SecureStore.deleteItemAsync(PUSH_OFF_OWED_KEY);
    } catch {
      // still owed
    }
  })().finally(() => {
    turningOff = null;
  });
  return turningOff;
}

/** Tries again if an earlier `unregisterPush` did not get through. Never rejects. */
export async function retryOwedUnregister(): Promise<void> {
  const owed = await SecureStore.getItemAsync(PUSH_OFF_OWED_KEY).catch(() => null);
  if (owed === '1') await unregisterPush();
}

/**
 * Lets an unregistration finish first, so that it cannot take away the token fetched after it. Hands back, as `late`,
 * the one that outlasted the wait.
 */
async function settleUnregister(): Promise<{ late?: Promise<void> }> {
  const pending = turningOff ?? retryOwedUnregister();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = await Promise.race([
    pending.then(() => false),
    new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(true), UNREGISTER_WAIT_MS))),
  ]);
  clearTimeout(timer);
  // wrapped: a bare promise returned from an async function would be waited for
  return timedOut ? { late: pending } : {};
}

/** Foreground presentation + Android channel. Call once at startup. */
export function configureNotifications(): void {
  if (configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
  if (Platform.OS === 'android') {
    void Notifications.setNotificationChannelAsync(REMINDER_CHANNEL_ID, {
      name: t('reminders.channel'),
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: '#E8833A',
    });
  }
}

/**
 * Asks for permission and returns this phone's own push token, tagged with the service it belongs to:
 * `apns:<token>` on iPhone, `fcm:<token>` on Android. The `send-reminders` edge function sends straight to Apple
 * and Firebase and picks the service from that prefix, so no Expo account or EAS project is involved.
 * Android needs `google-services.json` in the build (see app.config.js); without it there is no token.
 */
export async function registerForPush(): Promise<PushRegistration> {
  if (!Device.isDevice) return { status: 'unavailable', reason: t('errors.pushSimulator') };
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return { status: 'unavailable', reason: t('errors.pushNoToken') };
  let waited: { late?: Promise<void> } = {};
  try {
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      ({ status } = await Notifications.requestPermissionsAsync());
    }
    if (status !== 'granted') return { status: 'denied' };
    waited = await settleUnregister();
    const token = await Notifications.getDevicePushTokenAsync();
    if (typeof token.data !== 'string' || !token.data) return { status: 'unavailable', reason: t('errors.pushNoToken'), ...waited };
    return { status: 'granted', token: `${Platform.OS === 'ios' ? 'apns' : 'fcm'}:${token.data}`, ...waited };
  } catch (e) {
    return { status: 'unavailable', reason: e instanceof Error ? e.message : t('errors.pushNoToken'), ...waited };
  }
}

import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { t } from '@/i18n';

export type PushRegistration =
  | { status: 'granted'; token: string }
  | { status: 'denied' }
  | { status: 'unavailable'; reason: string };

/** Android channel the `send-reminders` edge function targets. */
export const REMINDER_CHANNEL_ID = 'reminders';

let configured = false;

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
  try {
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      ({ status } = await Notifications.requestPermissionsAsync());
    }
    if (status !== 'granted') return { status: 'denied' };
    const token = await Notifications.getDevicePushTokenAsync();
    if (typeof token.data !== 'string' || !token.data) return { status: 'unavailable', reason: t('errors.pushNoToken') };
    return { status: 'granted', token: `${Platform.OS === 'ios' ? 'apns' : 'fcm'}:${token.data}` };
  } catch (e) {
    return { status: 'unavailable', reason: e instanceof Error ? e.message : t('errors.pushNoToken') };
  }
}

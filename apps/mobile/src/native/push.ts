import { Platform } from 'react-native';
import Constants from 'expo-constants';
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

/** EAS project id from the app config (`extra.eas.projectId`), if configured. */
export function getEasProjectId(): string | null {
  const extra = (Constants.expoConfig?.extra ?? {}) as { eas?: { projectId?: unknown } };
  const fromExtra = extra.eas?.projectId;
  if (typeof fromExtra === 'string' && fromExtra) return fromExtra;
  const fromEas = (Constants as unknown as { easConfig?: { projectId?: unknown } }).easConfig?.projectId;
  return typeof fromEas === 'string' && fromEas ? fromEas : null;
}

/**
 * Asks for permission and returns the Expo push token (`ExponentPushToken[...]`). The `send-reminders` edge function
 * sends through the Expo Push API, so a raw APNs/FCM token would never be delivered. Without an EAS project id
 * there is no valid Expo token: registration is skipped (dev log) and nothing is saved.
 */
export async function registerForPush(): Promise<PushRegistration> {
  if (!Device.isDevice) return { status: 'unavailable', reason: t('errors.pushSimulator') };
  const projectId = getEasProjectId();
  if (!projectId) {
    if (__DEV__) console.log('[push] extra.eas.projectId is not configured: skipping Expo push token registration');
    return { status: 'unavailable', reason: t('errors.pushNoProject') };
  }
  try {
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      ({ status } = await Notifications.requestPermissionsAsync());
    }
    if (status !== 'granted') return { status: 'denied' };
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    return { status: 'granted', token: String(token.data) };
  } catch (e) {
    return { status: 'unavailable', reason: e instanceof Error ? e.message : t('errors.pushNoToken') };
  }
}

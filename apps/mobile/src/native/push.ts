import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';

export type PushRegistration =
  | { status: 'granted'; token: string; tokenType: 'ios' | 'android' }
  | { status: 'denied' }
  | { status: 'unavailable'; reason: string };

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
    void Notifications.setNotificationChannelAsync('reminders', {
      name: '마감/일정 알림',
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: '#E8833A',
    });
  }
}

/**
 * Asks for permission and returns the native APNs / FCM token (what the Supabase
 * `send-reminders` function pushes to). Phase 2 saves it with `devices.updatePushToken`.
 */
export async function registerForPush(): Promise<PushRegistration> {
  if (!Device.isDevice) return { status: 'unavailable', reason: '시뮬레이터에서는 푸시를 받을 수 없어요' };
  try {
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      ({ status } = await Notifications.requestPermissionsAsync());
    }
    if (status !== 'granted') return { status: 'denied' };
    const token = await Notifications.getDevicePushTokenAsync();
    return { status: 'granted', token: String(token.data), tokenType: Platform.OS === 'android' ? 'android' : 'ios' };
  } catch (e) {
    return { status: 'unavailable', reason: e instanceof Error ? e.message : '푸시 토큰을 가져오지 못했어요' };
  }
}

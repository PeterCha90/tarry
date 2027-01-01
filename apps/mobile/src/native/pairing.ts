import { Platform } from 'react-native';
import * as Device from 'expo-device';
import type { DevicePlatform } from '@tarry/shared';
import { t } from '@/i18n';

export function normalizeCodeInput(input: string): string {
  return input.replace(/\D/g, '').slice(0, 6);
}

export function currentPlatform(): DevicePlatform {
  return Platform.OS === 'android' ? 'android' : 'ios';
}

/** Human friendly device name for the device list, e.g. "iPhone 18 Pro". */
export function currentDeviceName(): string {
  return Device.deviceName ?? Device.modelName ?? (Platform.OS === 'android' ? t('device.myAndroid') : t('device.myIphone'));
}

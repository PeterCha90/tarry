import { Platform } from 'react-native';
import * as Device from 'expo-device';
import { parsePairingInput } from '@tarry/client';
import type { DevicePlatform } from '@tarry/shared';
import { t } from '@/i18n';

/**
 * Extracts the 6 digit pairing code from a scanned QR payload or typed text. The PC app renders exactly
 * `tarry://pair?code=XXXXXX`; a bare 6 digit code is accepted for manual entry. Anything else is not ours.
 */
export function parsePairingPayload(raw: string): string | null {
  return parsePairingInput(raw);
}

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

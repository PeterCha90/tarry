import { Platform } from 'react-native';
import * as Device from 'expo-device';
import type { DevicePlatform } from '@tarry/shared';

/**
 * Extracts the 6 digit pairing code from what a QR code (or pasted text) contains.
 * Accepted: `123456`, `tarry://pair?code=123456`, `https://.../pair?code=123456`,
 * or JSON `{"code":"123456"}`.
 */
export function parsePairingPayload(raw: string): string | null {
  const text = raw.trim();
  if (/^\d{6}$/.test(text)) return text;
  try {
    const j: unknown = JSON.parse(text);
    if (j && typeof j === 'object' && 'code' in j) {
      const c = String((j as { code: unknown }).code);
      if (/^\d{6}$/.test(c)) return c;
    }
  } catch {
    // not JSON
  }
  const m = text.match(/[?&]code=(\d{6})(?:&|$)/);
  return m?.[1] ?? null;
}

export function normalizeCodeInput(input: string): string {
  return input.replace(/\D/g, '').slice(0, 6);
}

export function currentPlatform(): DevicePlatform {
  return Platform.OS === 'android' ? 'android' : 'ios';
}

/** Human friendly device name for the device list, e.g. "iPhone 18 Pro". */
export function currentDeviceName(): string {
  return Device.deviceName ?? Device.modelName ?? (Platform.OS === 'android' ? '내 Android' : '내 iPhone');
}

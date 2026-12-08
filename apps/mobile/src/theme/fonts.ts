import * as Font from 'expo-font';
import { sans } from '@tarry/a2ui-native';

/**
 * Pretendard ships inside the app: four files, one per weight, registered under their PostScript names
 * (`sans.regular` .. `sans.bold`). Text picks a weight by family name, never with `fontWeight` (a custom family
 * plus `fontWeight` gives a fake bold on Android).
 */
/* eslint-disable @typescript-eslint/no-require-imports */
const FILES: Record<string, number> = {
  [sans.regular]: require('pretendard/dist/public/static/Pretendard-Regular.otf'),
  [sans.medium]: require('pretendard/dist/public/static/Pretendard-Medium.otf'),
  [sans.semibold]: require('pretendard/dist/public/static/Pretendard-SemiBold.otf'),
  [sans.bold]: require('pretendard/dist/public/static/Pretendard-Bold.otf'),
};
/* eslint-enable @typescript-eslint/no-require-imports */

/** Loaded once before the first screen. Never rejects: if a file fails, text falls back to the system font. */
export async function loadFonts(): Promise<void> {
  try {
    await Font.loadAsync(FILES);
  } catch {
    // keep going with the system font
  }
}

export { sans };
export type { SansWeight } from '@tarry/a2ui-native';

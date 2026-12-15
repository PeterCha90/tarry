import * as Font from 'expo-font';
import { sans } from '@tarry/a2ui-native';
import { TITLE_GLYPHS } from './titleGlyphs';

/**
 * Pretendard ships inside the app: four files, one per weight, registered under their PostScript names
 * (`sans.regular` .. `sans.bold`). Text picks a weight by family name, never with `fontWeight` (a custom family
 * plus `fontWeight` gives a fake bold on Android).
 */
/**
 * Screen titles use Jua (배달의민족 주아체). Only the glyphs our titles need ship with the app: a 99 KB subset
 * instead of the 2.1 MB font (scripts/build-title-font.py; `TITLE_GLYPHS` lists what it covers).
 */
export const TITLE_FONT = 'TarryTitle-Regular';
const titleGlyphs = new Set(TITLE_GLYPHS);

/**
 * The family for a title. A title with any character outside the subset (an agent the user named themselves,
 * for example) is drawn whole in Pretendard, so a word is never half one font and half another.
 */
export function titleFont(text: string): string {
  for (const ch of text) if (!titleGlyphs.has(ch)) return sans.bold;
  return TITLE_FONT;
}

/* eslint-disable @typescript-eslint/no-require-imports */
const FILES: Record<string, number> = {
  [sans.regular]: require('pretendard/dist/public/static/Pretendard-Regular.otf'),
  [sans.medium]: require('pretendard/dist/public/static/Pretendard-Medium.otf'),
  [sans.semibold]: require('pretendard/dist/public/static/Pretendard-SemiBold.otf'),
  [sans.bold]: require('pretendard/dist/public/static/Pretendard-Bold.otf'),
  [TITLE_FONT]: require('../../assets/fonts/TarryTitle.ttf'),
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

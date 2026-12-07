import { useSyncExternalStore } from 'react';
import { Appearance } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { createStore } from '@/data/store';

/** The user's theme choice. Local to this device (no account column); 'system' follows the OS live. */
export type ThemePref = 'system' | 'light' | 'dark';

export const THEME_PREF_KEY = 'tarry.theme';

export function parseThemePref(raw: unknown): ThemePref {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
}

const prefStore = createStore<ThemePref>('system');

/**
 * Tell the OS about the choice so native chrome (alerts, keyboard, pickers, native tab bar, status bar)
 * follows it too. 'auto' removes the override, so System keeps following OS changes live.
 * Needs `userInterfaceStyle: "automatic"` in app.json (it is).
 */
function applyNative(pref: ThemePref): void {
  try {
    Appearance.setColorScheme(pref === 'system' ? 'auto' : pref);
  } catch {
    // native module unavailable; the JS theme still follows the pref
  }
}

export function currentThemePref(): ThemePref {
  return prefStore.getSnapshot();
}

/** Load the saved choice once at startup; resolves before the first themed screen is drawn. */
export async function bootstrapThemePref(): Promise<ThemePref> {
  let pref: ThemePref = 'system';
  try {
    pref = parseThemePref(await SecureStore.getItemAsync(THEME_PREF_KEY));
  } catch {
    // unreadable storage: fall back to System
  }
  applyNative(pref);
  prefStore.set(pref);
  return pref;
}

/** The user picked a theme: apply it at once everywhere and remember it. */
export async function setThemePref(pref: ThemePref): Promise<void> {
  applyNative(pref);
  prefStore.set(pref);
  try {
    await SecureStore.setItemAsync(THEME_PREF_KEY, pref);
  } catch {
    // not persisted; still applied for this session
  }
}

/** Test helper. */
export function resetThemePref(pref: ThemePref = 'system'): void {
  applyNative(pref);
  prefStore.set(pref);
}

export function useThemePref(): { pref: ThemePref; setPref: (pref: ThemePref) => Promise<void> } {
  const pref = useSyncExternalStore(prefStore.subscribe, prefStore.getSnapshot, prefStore.getSnapshot);
  return { pref, setPref: setThemePref };
}

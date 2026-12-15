import { useSyncExternalStore } from 'react';
import { Appearance } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { TarryClient } from '@tarry/client';
import { createStore } from '@/data/store';

/**
 * The user's theme choice; 'system' follows the OS live. Cached on this device and shared with the account's
 * other devices through `user_metadata.theme` (see `syncThemeWithAccount`).
 */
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

/** Apply a theme and remember it on this device. */
async function applyAndStore(pref: ThemePref): Promise<void> {
  applyNative(pref);
  prefStore.set(pref);
  try {
    await SecureStore.setItemAsync(THEME_PREF_KEY, pref);
  } catch {
    // not persisted; still applied for this session
  }
}

// ---- account sync (`user_metadata.theme`, shared with the PC) ----

/** `get()` is null when the account never had a theme; it rejects when the account cannot be read. */
export interface ThemePort {
  get(): Promise<ThemePref | null>;
  set(pref: ThemePref): Promise<void>;
}

export const THEME_PENDING_KEY = 'tarry.theme.pending';
let themePort: ThemePort | null = null;

export function setThemePort(next: ThemePort | null): void {
  themePort = next;
}

async function readPending(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(THEME_PENDING_KEY)) === '1';
  } catch {
    return false;
  }
}
async function writePending(v: boolean): Promise<void> {
  try {
    if (v) await SecureStore.setItemAsync(THEME_PENDING_KEY, '1');
    else await SecureStore.deleteItemAsync(THEME_PENDING_KEY);
  } catch {
    // best effort
  }
}

/**
 * Same rules as the PC (`decideTheme` there):
 *  - a choice that never reached the account (offline / signed out) wins and is pushed
 *  - otherwise the account value wins (it may have been changed on the PC)
 *  - the account never had one: share an explicit local choice, keep 'system' to ourselves
 */
export function reconcileTheme(local: ThemePref, pending: boolean, remote: ThemePref | null): { pref: ThemePref; push: boolean } {
  if (pending) return { pref: local, push: true };
  if (remote) return { pref: remote, push: false };
  return { pref: local, push: local !== 'system' };
}

/** Called after sign-in and whenever the app comes back to the foreground. */
export async function syncThemeWithAccount(port: ThemePort): Promise<ThemePref> {
  let remote: ThemePref | null;
  try {
    remote = await port.get();
  } catch {
    return currentThemePref(); // offline: keep the local theme
  }
  const res = reconcileTheme(currentThemePref(), await readPending(), remote);
  if (res.pref !== currentThemePref()) await applyAndStore(res.pref);
  if (res.push) {
    const ok = await port.set(res.pref).then(() => true, () => false);
    await writePending(!ok);
  }
  return res.pref;
}

/** The user picked a theme: apply it at once everywhere, remember it, and send it to the account. */
export async function setThemePref(pref: ThemePref): Promise<void> {
  await applyAndStore(pref);
  await writePending(true);
  const port = themePort;
  if (!port) return;
  if (await port.set(pref).then(() => true, () => false)) await writePending(false);
}

/** `user_metadata.theme` of the signed-in user. updateUser merges keys, so file_key / display_name are kept. */
export function createSupabaseThemePort(supabase: TarryClient['supabase']): ThemePort {
  return {
    async get() {
      // getUser() asks the server: the session's copy of user_metadata is stale after another device wrote it
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;
      if (!data.user) throw new Error('not signed in');
      const v = (data.user.user_metadata as Record<string, unknown> | undefined)?.theme;
      return v === 'system' || v === 'light' || v === 'dark' ? v : null;
    },
    async set(pref) {
      const { error } = await supabase.auth.updateUser({ data: { theme: pref } });
      if (error) throw error;
    },
  };
}

/** Test helper. */
export function resetThemePref(pref: ThemePref = 'system'): void {
  themePort = null;
  applyNative(pref);
  prefStore.set(pref);
}

export function useThemePref(): { pref: ThemePref; setPref: (pref: ThemePref) => Promise<void> } {
  const pref = useSyncExternalStore(prefStore.subscribe, prefStore.getSnapshot, prefStore.getSnapshot);
  return { pref, setPref: setThemePref };
}

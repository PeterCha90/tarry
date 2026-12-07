import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';
import type { TarryClient } from '@tarry/client';
import { createStore } from '@/data/store';
import { detectDeviceLanguage, i18n, currentLanguage, type Language } from './index';

/**
 * Language state: the active language lives in i18next; this module adds
 *  - a local cache (read at startup so the sign-in screens use it before any account exists), and
 *  - account sync through `profiles.locale` (a `LanguagePort`).
 */

export interface LanguagePort {
  get(): Promise<Language | null>;
  set(lang: Language): Promise<void>;
}

export interface LanguageCache {
  lang: Language;
  /** 'device' = guessed from the phone's language, 'user' = picked in Settings. */
  source: 'device' | 'user';
  /** false while a user choice has not reached the account yet (offline / signed out). */
  synced: boolean;
}

const CACHE_KEY = 'tarry.language';

export async function readLanguageCache(): Promise<LanguageCache | null> {
  try {
    const raw = await SecureStore.getItemAsync(CACHE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<LanguageCache>;
    if ((v.lang !== 'ko' && v.lang !== 'en') || (v.source !== 'device' && v.source !== 'user')) return null;
    return { lang: v.lang, source: v.source, synced: v.synced !== false };
  } catch {
    return null;
  }
}

export async function writeLanguageCache(cache: LanguageCache): Promise<void> {
  try {
    await SecureStore.setItemAsync(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // the cache is a convenience; the account value is the source of truth
  }
}

const languageStore = createStore<Language>(currentLanguage());
let lastCache: LanguageCache | null = null;
let port: LanguagePort | null = null;

/** The account port is only available once the real client exists; null with the mock adapter. */
export function setLanguagePort(next: LanguagePort | null): void {
  port = next;
}

function apply(lang: Language): void {
  if (currentLanguage() !== lang) void i18n.changeLanguage(lang);
  languageStore.set(lang);
}

/** Load the cached choice (else the device language) once at startup. */
export async function bootstrapLanguage(): Promise<Language> {
  const cache = await readLanguageCache();
  lastCache = cache;
  const lang = cache?.lang ?? detectDeviceLanguage();
  apply(lang);
  return lang;
}

/** What to do when the account value (`remote`, null = unknown) is read after sign-in. */
export function reconcileLanguage(cache: LanguageCache | null, remote: Language | null, device: Language): { lang: Language; push: boolean; cache: LanguageCache } {
  const local: LanguageCache = cache ?? { lang: device, source: 'device', synced: false };
  // an unsynced user choice always wins and is pushed
  if (local.source === 'user' && !local.synced) return { lang: local.lang, push: true, cache: local };
  if (remote === null) return { lang: local.lang, push: false, cache: local };
  // profiles.locale defaults to 'ko', so 'ko' on the account can mean "never set": keep a non-Korean device language
  if (local.source === 'device' && remote === 'ko' && local.lang !== 'ko') return { lang: local.lang, push: true, cache: local };
  return { lang: remote, push: false, cache: { lang: remote, source: 'user', synced: true } };
}

/** Called once per signed-in user. */
export async function syncLanguageWithAccount(accountPort: LanguagePort): Promise<Language> {
  const remote = await accountPort.get().catch(() => null);
  const res = reconcileLanguage(lastCache, remote, detectDeviceLanguage());
  apply(res.lang);
  let cache = res.cache;
  if (res.push) {
    const ok = await accountPort.set(res.lang).then(() => true, () => false);
    cache = { ...cache, synced: ok };
  }
  lastCache = cache;
  await writeLanguageCache(cache);
  return res.lang;
}

/** The user picked a language: apply it at once, cache it, and send it to the account when signed in. */
export async function setAppLanguage(lang: Language): Promise<void> {
  apply(lang);
  let cache: LanguageCache = { lang, source: 'user', synced: false };
  lastCache = cache;
  await writeLanguageCache(cache);
  if (!port) return;
  const ok = await port.set(lang).then(() => true, () => false);
  if (ok) {
    cache = { ...cache, synced: true };
    lastCache = cache;
    await writeLanguageCache(cache);
  }
}

/** Test helper: forget cached state. */
export function resetLanguageState(lang: Language = 'ko'): void {
  lastCache = null;
  port = null;
  apply(lang);
}

export function useLanguage(): { language: Language; setLanguage: (lang: Language) => Promise<void> } {
  const language = useSyncExternalStore(languageStore.subscribe, languageStore.getSnapshot, languageStore.getSnapshot);
  return { language, setLanguage: setAppLanguage };
}

/** `profiles.locale` of the signed-in user, through the existing supabase client. */
export function createSupabaseLanguagePort(supabase: TarryClient['supabase']): LanguagePort {
  const userId = async (): Promise<string | null> => {
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id ?? null;
  };
  return {
    async get() {
      const id = await userId();
      if (!id) return null;
      const { data, error } = await supabase.from('profiles').select('locale').eq('id', id).maybeSingle();
      if (error || !data) return null;
      return data.locale === 'en' ? 'en' : data.locale === 'ko' ? 'ko' : null;
    },
    async set(lang) {
      const id = await userId();
      if (!id) throw new Error('not signed in');
      const { error } = await supabase.from('profiles').update({ locale: lang }).eq('id', id);
      if (error) throw error;
    },
  };
}

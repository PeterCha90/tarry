import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en } from './en';
import { ko } from './ko';

/** The two supported UI languages. Mirrors `Language` from @tarry/shared (swapped in after merge). */
export type Lang = 'ko' | 'en';
export const LANGS: readonly Lang[] = ['ko', 'en'];
export const LANG_CACHE_KEY = 'tarry.pc.language';

export function isLang(v: unknown): v is Lang {
  return v === 'ko' || v === 'en';
}

/** ko* -> 'ko', anything else -> 'en'. */
export function resolveDeviceLanguage(): Lang {
  const list = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  const first = list.find(Boolean) ?? 'ko';
  return first.toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

export function readCachedLanguage(): Lang | null {
  try {
    const v = localStorage.getItem(LANG_CACHE_KEY);
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}

export function writeCachedLanguage(lang: Lang): void {
  try {
    localStorage.setItem(LANG_CACHE_KEY, lang);
  } catch {
    /* storage unavailable: the account value still applies */
  }
}

export const resources = { ko: { translation: ko }, en: { translation: en } } as const;

void i18next.use(initReactI18next).init({
  resources,
  lng: readCachedLanguage() ?? resolveDeviceLanguage(),
  fallbackLng: 'ko',
  supportedLngs: ['ko', 'en'],
  interpolation: { escapeValue: false },
  returnNull: false,
  initAsync: false,
});

export const i18n = i18next;

/** Translate outside React (stores, native bridge, notifications). Components use `useTranslation()`. */
export const t = i18next.t.bind(i18next);

export function currentLanguage(): Lang {
  return i18next.language === 'en' ? 'en' : 'ko';
}

/** BCP-47 tag for Intl. */
export function intlLocale(lang: Lang = currentLanguage()): string {
  return lang === 'en' ? 'en-US' : 'ko-KR';
}

/** Switch the UI language instantly. `persist` caches it locally (explicit choice or account value). */
export async function applyLanguage(lang: Lang, persist = true): Promise<void> {
  if (persist) writeCachedLanguage(lang);
  if (i18next.language !== lang) await i18next.changeLanguage(lang);
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

/** The agent's default name: only shown when the user never renamed it. */
export function defaultAgentName(lang: Lang = currentLanguage()): string {
  return lang === 'en' ? 'Tarry' : '태리';
}

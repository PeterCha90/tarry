import { NativeModules } from 'react-native';
import i18n from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import ko from './ko';
import en from './en';

export type Language = 'ko' | 'en';
export const LANGUAGES: readonly Language[] = ['ko', 'en'];
export const DEFAULT_LANGUAGE: Language = 'ko';

/** 'ko' | 'ko-KR' -> ko, anything else -> en; `null` for an unknown/empty value. */
function fromTag(tag: string | null | undefined): Language | null {
  if (!tag) return null;
  const base = tag.toLowerCase().split(/[-_]/)[0];
  if (base === 'ko') return 'ko';
  if (base === 'en') return 'en';
  return null;
}

/** Saved value if valid, else the first device locale ('ko*' -> ko, anything else -> en). */
export function resolveLanguage(value?: string | null, deviceLocales: readonly string[] = []): Language {
  const saved = fromTag(value);
  if (saved) return saved;
  const device = deviceLocales[0];
  return device ? (fromTag(device) ?? 'en') : DEFAULT_LANGUAGE;
}

/**
 * Device language without an extra native module. iOS: the system's preferred languages (Hermes' Intl only
 * reports languages the app bundle declares); Android: the locale identifier; Intl as the last resort.
 */
export function detectDeviceLanguage(): Language {
  try {
    const settings = NativeModules.SettingsManager?.settings as { AppleLanguages?: string[]; AppleLocale?: string } | undefined;
    const tags = [
      ...(settings?.AppleLanguages ?? []),
      settings?.AppleLocale,
      NativeModules.I18nManager?.localeIdentifier as string | undefined,
      Intl.DateTimeFormat().resolvedOptions().locale,
    ].filter((x): x is string => typeof x === 'string' && x.length > 0);
    return resolveLanguage(null, tags);
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

void i18n.use(initReactI18next).init({
  resources: { ko: { translation: ko }, en: { translation: en } },
  lng: detectDeviceLanguage(),
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: [...LANGUAGES],
  interpolation: { escapeValue: false },
  initAsync: false,
  react: { useSuspense: false },
});

export { i18n };

/** Translate outside React (helpers, ports). Components should use `useT()` so they re-render on a language change. */
export const t = i18n.t.bind(i18n);

export function currentLanguage(): Language {
  return i18n.language === 'en' ? 'en' : 'ko';
}

/** BCP 47 tag for `Intl`. */
export function localeTag(lang: Language = currentLanguage()): string {
  return lang === 'en' ? 'en-US' : 'ko-KR';
}

/** `const { t, language } = useT()` */
export function useT() {
  const { t: translate, i18n: instance } = useTranslation();
  return { t: translate, language: (instance.language === 'en' ? 'en' : 'ko') as Language };
}

/** The default agent is stored as "태리"; show it as "Tarry" in English. A renamed agent is shown as-is. */
export function agentName(name: string): string {
  return name === ko.agent.defaultName ? t('agent.defaultName') : name;
}

/** Just the translate function: `const tr = useTr()` (components that already have a theme `t`). */
export function useTr() {
  return useTranslation().t;
}

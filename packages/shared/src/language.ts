/** App languages (Korean + English only). Stored in `profiles.locale`. */
export type Language = 'ko' | 'en';

export const LANGUAGES: readonly Language[] = ['ko', 'en'];
export const DEFAULT_LANGUAGE: Language = 'ko';

/** Native name of each language, for the language picker. */
export const LANGUAGE_LABELS: Record<Language, string> = { ko: '한국어', en: 'English' };

export function isLanguage(v: unknown): v is Language {
  return v === 'ko' || v === 'en';
}

/** BCP 47 tag used with Intl for each language. */
export function intlLocale(lang: Language = DEFAULT_LANGUAGE): 'ko-KR' | 'en-US' {
  return lang === 'en' ? 'en-US' : 'ko-KR';
}

/**
 * The language to use now.
 *  - `value` is a stored choice ('ko' | 'en', also tolerates 'EN'): it wins.
 *  - otherwise (never chosen) fall back to the device languages in order: `ko*` -> 'ko', any other -> 'en'.
 *  - no device languages known either -> DEFAULT_LANGUAGE.
 */
export function resolveLanguage(value?: string | null, deviceLocales?: readonly string[]): Language {
  const stored = value?.trim().toLowerCase();
  if (stored === 'ko' || stored === 'en') return stored;
  for (const d of deviceLocales ?? []) {
    if (typeof d !== 'string') continue;
    const t = d.trim().toLowerCase();
    if (!t) continue;
    return t === 'ko' || t.startsWith('ko-') || t.startsWith('ko_') ? 'ko' : 'en';
  }
  return DEFAULT_LANGUAGE;
}

/** Default agent name: 태리 / Tarry (only while the user has not renamed the agent). */
export function defaultAgentName(lang: Language = DEFAULT_LANGUAGE): string {
  return lang === 'en' ? 'Tarry' : '태리';
}

/**
 * Name to show for the agent. A stored name equal to either default ("태리" / "Tarry") means the user never
 * renamed the agent, so it follows the language; any other name is shown as-is.
 */
export function displayAgentName(name: string | null | undefined, lang: Language = DEFAULT_LANGUAGE): string {
  const n = name?.trim();
  if (!n || n === '태리' || n === 'Tarry') return defaultAgentName(lang);
  return n;
}

/** Title of the notes-to-self conversation. */
export function notesTitle(lang: Language = DEFAULT_LANGUAGE): string {
  return lang === 'en' ? 'Archive' : '보관소';
}

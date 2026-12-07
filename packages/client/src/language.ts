import { isLanguage, resolveLanguage, type Language } from '@tarry/shared';
import type { AuthStorage } from './types.js';

/**
 * The language the client speaks right now (client-side error / confirmation text, `useLanguage()`).
 *
 * Source of truth is `profiles.locale` (synced across devices). The store also caches the choice in the
 * injected AuthStorage so the sign-in screens use it before login, and starts from the device language
 * until the user has chosen one.
 */
export interface LanguageStore {
  /** Current language (synchronous; always valid). */
  get(): Language;
  /** True once the user chose a language (locally cached or read from the profile). */
  isExplicit(): boolean;
  /**
   * Change the language. `persist` (default true) also writes the local cache. Notifies subscribers
   * only when the value changed. Never talks to the server: use `client.profile.setLanguage` for that.
   */
  set(lang: Language, opts?: { explicit?: boolean; persist?: boolean }): void;
  subscribe(listener: () => void): () => void;
  /** Reads the local cache (once). Resolves with the language after hydration. */
  hydrate(): Promise<Language>;
}

export function deviceLocales(): readonly string[] {
  const g = globalThis as { navigator?: { languages?: readonly string[]; language?: string } };
  const nav = g.navigator;
  if (nav?.languages?.length) return nav.languages;
  if (nav?.language) return [nav.language];
  try {
    return [new Intl.DateTimeFormat().resolvedOptions().locale];
  } catch {
    return [];
  }
}

export interface LanguageStoreOptions {
  storage?: AuthStorage;
  storageKey?: string;
  /** Override device language detection (apps may read expo-localization). */
  deviceLocales?: () => readonly string[];
  /** Start value (e.g. from SSR / tests). Treated as an explicit choice. */
  initial?: Language;
}

export function createLanguageStore(opts: LanguageStoreOptions = {}): LanguageStore {
  const key = opts.storageKey ?? 'tarry.language';
  const devices = opts.deviceLocales ?? deviceLocales;
  let explicit = opts.initial !== undefined;
  let current: Language = opts.initial ?? resolveLanguage(null, devices());
  const listeners = new Set<() => void>();
  let hydrating: Promise<Language> | null = null;

  const emit = () => {
    for (const l of [...listeners]) l();
  };

  const store: LanguageStore = {
    get: () => current,
    isExplicit: () => explicit,
    set(lang, o = {}) {
      if (!isLanguage(lang)) return;
      const wasExplicit = explicit;
      if (o.explicit !== false) explicit = true;
      if (o.persist !== false && opts.storage) {
        try {
          void Promise.resolve(opts.storage.setItem(key, lang)).catch(() => undefined);
        } catch {
          /* cache is best effort */
        }
      }
      if (lang !== current) {
        current = lang;
        emit();
      } else if (!wasExplicit && explicit) {
        emit();
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate() {
      hydrating ??= (async () => {
        try {
          const cached = opts.storage ? await opts.storage.getItem(key) : null;
          // a choice made while hydrating wins over the stale cache
          if (isLanguage(cached) && !explicit) store.set(cached, { persist: false });
        } catch {
          /* ignore */
        }
        return current;
      })();
      return hydrating;
    },
  };
  return store;
}


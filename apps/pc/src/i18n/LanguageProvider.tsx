import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../data/hooks';
import { useNative, useTarryClient } from '../data/provider';
import type { LanguagePort } from '../data/ports';
import { onAppFocus } from '../data/appFocus';
import { applyLanguage, currentLanguage, i18n, readCachedLanguage, resolveDeviceLanguage, type Lang } from './index';

const PENDING_KEY = 'tarry.pc.languagePending';

function readPending(): boolean {
  try {
    return localStorage.getItem(PENDING_KEY) === '1';
  } catch {
    return false;
  }
}
function writePending(v: boolean): void {
  try {
    if (v) localStorage.setItem(PENDING_KEY, '1');
    else localStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Resolve the language after sign-in (pure, so it is unit-tested).
 *  - an unsynced local choice wins and is pushed to the account
 *  - a cached language means the account value is authoritative (it may have changed on another device)
 *  - no cache + account 'en' -> 'en'; no cache + account 'ko' is ambiguous (column default), so the device language
 *    decides and is pushed (first run)
 */
export function decideLanguage(input: { remote: Lang | null; cached: Lang | null; pending: boolean; device: Lang }): { apply: Lang; push: boolean } {
  const { remote, cached, pending, device } = input;
  if (pending && cached) return { apply: cached, push: true };
  if (cached) return { apply: remote ?? cached, push: false };
  if (remote === 'en') return { apply: 'en', push: false };
  if (remote === 'ko') return device === 'ko' ? { apply: 'ko', push: false } : { apply: device, push: true };
  return { apply: device, push: false };
}

interface LanguageContextValue {
  language: Lang;
  /** Switch instantly, cache locally, then sync to the account. Rejects when the account update fails. */
  setLanguage(lang: Lang): Promise<void>;
}

const Ctx = createContext<LanguageContextValue | null>(null);

export function useAppLanguage(): LanguageContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppLanguage must be used inside <LanguageProvider>');
  return v;
}

/** Keeps react state, the i18next instance, the local cache and `profiles.locale` in step. */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const client = useTarryClient();
  const native = useNative();
  const { state } = useAuth();
  const [language, setLang] = useState<Lang>(currentLanguage());
  const port = client.language;
  const portRef = useRef<LanguagePort>(port);
  portRef.current = port;

  useEffect(() => {
    const on = () => setLang(currentLanguage());
    i18n.on('languageChanged', on);
    document.documentElement.lang = currentLanguage();
    return () => i18n.off('languageChanged', on);
  }, []);

  // the tray menu (Rust) follows the language
  useEffect(() => {
    void native.setTrayLanguage(language).catch(() => undefined);
  }, [native, language]);

  // account sync after sign-in, and again whenever the window comes back to the front
  // (the language may have been changed on the phone in the meantime)
  const userId = state.status === 'signedIn' ? state.user.id : null;
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    const sync = async () => {
      let remote: Lang | null = null;
      try {
        remote = await portRef.current.get();
      } catch {
        return; // offline: keep the local language
      }
      if (!alive) return;
      const d = decideLanguage({ remote, cached: readCachedLanguage(), pending: readPending(), device: resolveDeviceLanguage() });
      if (d.apply !== currentLanguage()) await applyLanguage(d.apply);
      if (d.push && alive) {
        try {
          await portRef.current.set(d.apply);
          writePending(false);
        } catch {
          writePending(true);
        }
      }
    };
    void sync();
    const off = onAppFocus(() => void sync());
    return () => {
      alive = false;
      off();
    };
  }, [userId]);

  const setLanguage = useCallback(
    async (lang: Lang) => {
      await applyLanguage(lang);
      if (!userId) return;
      writePending(true);
      await portRef.current.set(lang);
      writePending(false);
    },
    [userId],
  );

  const value = useMemo(() => ({ language, setLanguage }), [language, setLanguage]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

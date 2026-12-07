import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Language } from '@tarry/shared';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { qk } from './keys.js';
import { useSession, useTarryClient } from './provider.js';

/** Current language, synchronously (no network). Re-renders when it changes. */
export function useLanguageValue(): Language {
  const client = useTarryClient();
  return useSyncExternalStore(client.language.subscribe, client.language.get, client.language.get);
}

export interface UseLanguage {
  language: Language;
  /** Optimistic: the UI switches at once, then `profiles.locale` is written (reverted on failure; the promise rejects). */
  setLanguage(lang: Language): Promise<void>;
  /** True until the local cache was read and (when signed in) the account's language was fetched. */
  loading: boolean;
}

/**
 * The app language (한국어 / English).
 *  - signed out: cached choice, else device language (so the sign-in screens are localized);
 *  - signed in: `profiles.locale`, refetched when the window / app regains focus (react-query focus; React Native
 *    apps should wire `focusManager` to AppState) and after reconnects. `profiles` is not in the realtime
 *    publication, so there is no push; focus refetch is what syncs the other device.
 */
export function useLanguage(): UseLanguage {
  const client = useTarryClient();
  const qc = useQueryClient();
  const { status } = useSession();
  const language = useLanguageValue();
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let alive = true;
    void client.language.hydrate().finally(() => alive && setHydrated(true));
    return () => {
      alive = false;
    };
  }, [client]);

  const q = useQuery({
    queryKey: qk.language,
    queryFn: () => client.profile.getLanguage(),
    enabled: status === 'signedIn',
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const m = useMutation({
    mutationFn: (lang: Language) => client.profile.setLanguage(lang),
    onSuccess: (_v, lang) => qc.setQueryData(qk.language, lang),
    onError: () => void qc.invalidateQueries({ queryKey: qk.language }),
  });

  const setLanguage = useCallback((lang: Language) => m.mutateAsync(lang), [m]);

  // the browser tab becomes visible again without a window focus event (some webviews): refetch too
  useEffect(() => {
    const doc = (globalThis as { document?: { addEventListener(t: string, f: () => void): void; removeEventListener(t: string, f: () => void): void; visibilityState?: string } }).document;
    if (!doc || status !== 'signedIn') return;
    const onVisible = () => {
      if (doc.visibilityState === 'visible') void qc.invalidateQueries({ queryKey: qk.language });
    };
    doc.addEventListener('visibilitychange', onVisible);
    return () => doc.removeEventListener('visibilitychange', onVisible);
  }, [qc, status]);

  const loading = !hydrated || status === 'loading' || (status === 'signedIn' && q.isPending);
  return { language, setLanguage, loading };
}

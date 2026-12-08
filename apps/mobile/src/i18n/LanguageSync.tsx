import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@/data/hooks';
import { useClientRuntime } from '@/data/provider';
import { createSupabaseThemePort, setThemePort, syncThemeWithAccount } from '@/theme/pref';
import { createSupabaseLanguagePort, setLanguagePort, syncLanguageWithAccount } from './language';

/**
 * Mounted once under the data provider: wires the account ports for language and theme, and reconciles both
 * after sign-in and every time the app returns to the foreground (either may have been changed on the PC).
 */
export function LanguageSync() {
  const runtime = useClientRuntime();
  const { status, session } = useAuth();
  const userId = status === 'signedIn' ? (session?.userId ?? null) : null;

  useEffect(() => {
    if (!runtime || !userId) {
      setLanguagePort(null);
      setThemePort(null);
      return;
    }
    const language = createSupabaseLanguagePort(runtime.client.supabase);
    const theme = createSupabaseThemePort(runtime.client.supabase);
    setLanguagePort(language);
    setThemePort(theme);
    const sync = () => {
      void syncLanguageWithAccount(language);
      void syncThemeWithAccount(theme);
    };
    sync();
    let last = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && last !== 'active') sync();
      last = next;
    });
    return () => {
      sub.remove();
      setLanguagePort(null);
      setThemePort(null);
    };
  }, [runtime, userId]);

  return null;
}

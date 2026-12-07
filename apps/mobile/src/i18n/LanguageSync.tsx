import { useEffect } from 'react';
import { useAuth } from '@/data/hooks';
import { useClientRuntime } from '@/data/provider';
import { createSupabaseLanguagePort, setLanguagePort, syncLanguageWithAccount } from './language';

/** Mounted once under the data provider: wires the account port and reconciles the language after sign-in. */
export function LanguageSync() {
  const runtime = useClientRuntime();
  const { status, session } = useAuth();
  const userId = status === 'signedIn' ? (session?.userId ?? null) : null;

  useEffect(() => {
    if (!runtime || !userId) {
      setLanguagePort(null);
      return;
    }
    const port = createSupabaseLanguagePort(runtime.client.supabase);
    setLanguagePort(port);
    void syncLanguageWithAccount(port);
    return () => setLanguagePort(null);
  }, [runtime, userId]);

  return null;
}

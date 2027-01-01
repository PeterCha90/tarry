import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { TarryClient } from '../client.js';
import { TarryError } from '../errors.js';
import { invalidationKeysFor, qk } from './keys.js';

/** Query client defaults used by Tarry (realtime keeps data fresh, so refetch-on-focus stays cheap and short-staled). */
export function createTarryQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        gcTime: 10 * 60_000,
        retry: (count, error) => {
          if (error instanceof TarryError && ['validation', 'not_authenticated', 'core_offline'].includes(error.code)) {
            return false;
          }
          return count < 2;
        },
      },
      mutations: { retry: false },
    },
  });
}

const ClientContextRef = createContext<TarryClient | null>(null);

export interface TarryProviderProps {
  client: TarryClient;
  /** Provide your own QueryClient (e.g. with a persister); defaults to `createTarryQueryClient()`. */
  queryClient?: QueryClient;
  /** Start realtime automatically while a session exists. Default true. */
  realtime?: boolean;
  children: ReactNode;
}

export function TarryProvider({ client, queryClient, realtime = true, children }: TarryProviderProps) {
  const qc = useMemo(() => queryClient ?? createTarryQueryClient(), [queryClient]);
  return (
    <ClientContextRef.Provider value={client}>
      <QueryClientProvider client={qc}>
        <RealtimeBridge client={client} enabled={realtime} />
        {children}
      </QueryClientProvider>
    </ClientContextRef.Provider>
  );
}

/** Starts realtime while signed in, invalidates caches on DB changes, resyncs after reconnects. */
function RealtimeBridge({ client, enabled }: { client: TarryClient; enabled: boolean }) {
  const qc = useQueryClient();
  const { status, userId } = useSession();

  useEffect(() => {
    if (!enabled) return;
    const off = client.realtime.addListener({
      onDbChange: (change) => {
        for (const key of invalidationKeysFor(change.table)) void qc.invalidateQueries({ queryKey: key });
      },
      onCoreReleased: () => void qc.invalidateQueries({ queryKey: qk.devices }),
      onSubscribed: ({ reconnect }) => {
        // events during the gap are lost: refetch everything
        if (reconnect) void qc.invalidateQueries({ queryKey: qk.root });
      },
    });
    return off;
  }, [client, qc, enabled]);

  useEffect(() => {
    // tell the server which auth session this device uses, so signing the device out ends it; best effort
    if (userId) void client.devices.bindSession().catch(() => undefined);
  }, [client, userId]);

  useEffect(() => {
    if (!enabled) return;
    if (status === 'signedIn') {
      client.realtime.start().catch(() => undefined); // the hub retries on channel errors; a failed first start is retried on next sign-in
      return () => {
        void client.realtime.stop();
      };
    }
    if (status === 'signedOut') {
      client.live.clear();
      qc.removeQueries({ queryKey: qk.root });
    }
    return undefined;
  }, [client, qc, enabled, status]);

  return null;
}

export function useTarryClient(): TarryClient {
  const c = useContext(ClientContextRef);
  if (!c) throw new Error('useTarryClient must be used inside <TarryProvider>');
  return c;
}

export interface SessionState {
  status: 'loading' | 'signedIn' | 'signedOut';
  session: Session | null;
  userId: string | null;
}

/** Current auth session; updates on sign-in / sign-out / token refresh. */
export function useSession(): SessionState {
  const client = useTarryClient();
  const [state, setState] = useState<SessionState>({ status: 'loading', session: null, userId: null });

  useEffect(() => {
    let alive = true;
    const apply = (session: Session | null) => {
      if (!alive) return;
      setState((prev) => {
        const next: SessionState = {
          status: session ? 'signedIn' : 'signedOut',
          session,
          userId: session?.user.id ?? null,
        };
        // keep identity when only the token refreshed for the same user
        return prev.status === next.status && prev.userId === next.userId && prev.session?.access_token === session?.access_token
          ? prev
          : next;
      });
    };
    client.auth.getSession().then(apply, () => apply(null));
    const off = client.auth.onAuthStateChange((_event, session) => apply(session));
    return () => {
      alive = false;
      off();
    };
  }, [client]);

  return state;
}

/** The auth actions (`signUp`, `signInWithPassword`, `sendEmailOtp`, `verifyEmailOtp`, `signOut`, re-auth...). */
export function useAuth() {
  return useTarryClient().auth;
}

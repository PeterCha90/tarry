import { useMemo, type ReactNode } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { createTarryClient, type TarryClient } from '@tarry/client';
import { TarryProvider, createTarryQueryClient } from '@tarry/client/react';
import type { RelayClient } from '@tarry/relay/client';
import { createA2uiHost } from './a2uiBridge';
import { createClientPorts } from './clientPorts';
import { DataContext, type ClientRuntime, type DataContextValue } from './context';
import { RELAY_URL, SUPABASE_ANON_KEY, SUPABASE_URL } from './env';
import { useTr } from '@/i18n';
import { AppText, Screen } from '@/ui/primitives';
import { createAccountFileKey, createRelayFiles } from '@/native/fileTransfer';
import { createSecureAuthStorage, createSecureKeyStore } from '@/native/keyStore';

interface Built {
  value: DataContextValue;
  runtime: ClientRuntime;
}

let built: Built | null = null;

/** App screens reachable from `open.screen` actions of A2UI surfaces. */
const SCREEN_ROUTES: Record<string, string> = {
  todo: '/todo',
  todos: '/todo',
  calendar: '/calendar',
  bookmark: '/bookmark',
  bookmarks: '/bookmark',
  chat: '/',
  settings: '/settings',
  memory: '/memory',
  devices: '/devices',
};

/** One client per app process (auth session, realtime channels and the query cache live in it). */
export function getClientRuntime(): Built {
  if (built) return built;
  const keyStore = createSecureKeyStore();
  const ref: { client: TarryClient | null } = { client: null };

  // relay token (edge function `relay-token`, 10 min), cached until shortly before it expires
  // (kept per user and device id: a token names both, so a new account or a new registration needs a new one)
  let cached: { userId: string; deviceId: string | null; token: string; exp: number } | null = null;
  const sessionUserId = async (): Promise<string> => {
    const client = ref.client;
    if (!client) throw new Error('client not ready');
    const { data } = await client.supabase.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw new Error('not signed in');
    return id;
  };
  const getToken = async ({ refresh }: { refresh: boolean }): Promise<string> => {
    const userId = await sessionUserId();
    const key = await keyStore.getDeviceKey();
    const deviceId = key?.deviceId ?? null;
    if (!refresh && cached && cached.userId === userId && cached.deviceId === deviceId && cached.exp - 30_000 > Date.now()) return cached.token;
    const client = ref.client;
    if (!client) throw new Error('client not ready');
    const { data, error } = await client.supabase.functions.invoke('relay-token', { body: deviceId ? { device_id: deviceId } : {} });
    if (error) throw error;
    const d = data as { token?: string; expires_at?: string } | null;
    if (!d?.token) throw new Error('relay-token returned no token');
    cached = { userId, deviceId, token: d.token, exp: d.expires_at ? Date.parse(d.expires_at) : Date.now() + 5 * 60_000 };
    return d.token;
  };

  const fileKey = createAccountFileKey({
    userId: sessionUserId,
    async getUserMetadata() {
      const client = ref.client;
      if (!client) throw new Error('client not ready');
      // getUser() reports network and server errors in `error` instead of throwing
      const { data, error } = await client.supabase.auth.getUser();
      if (error) throw error;
      if (!data.user) throw new Error('not signed in');
      return (data.user.user_metadata as Record<string, unknown> | undefined) ?? null;
    },
    async setUserMetadata(meta) {
      const client = ref.client;
      if (!client) throw new Error('client not ready');
      const { error } = await client.supabase.auth.updateUser({ data: meta });
      if (error) throw error;
    },
  });
  const files = RELAY_URL ? createRelayFiles({ baseUrl: RELAY_URL, getToken, getFileKey: fileKey }) : null;
  const client = createTarryClient({
    supabaseUrl: SUPABASE_URL,
    anonKey: SUPABASE_ANON_KEY,
    storage: createSecureAuthStorage(),
    storageKey: 'tarry.mobile.auth',
    keyStore,
    relayUrl: RELAY_URL,
    ...(files ? { relay: files.relay } : {}),
  });
  ref.client = client;
  const queryClient = createTarryQueryClient();
  const ports = createClientPorts({ client, queryClient, ...(files ? { deleteRelayFile: (id: string) => files.raw.deleteFile(id) } : {}) });
  const host = createA2uiHost({
    client,
    queryClient,
    core: ports.core.state,
    openUrl: (url) => void WebBrowser.openBrowserAsync(url),
    openScreen: (screen, params) => {
      const path = SCREEN_ROUTES[screen];
      if (path) router.navigate({ pathname: path as never, params: (params ?? {}) as never });
    },
  });
  const runtime: ClientRuntime = { client, queryClient, relay: (files?.raw as RelayClient | undefined) ?? null, fileKey: files ? fileKey : null, host };
  built = { runtime, value: { ports, mock: null, runtime } };
  return built;
}

export function ClientBackedProvider({ children }: { children: ReactNode }) {
  const tr = useTr();
  const configured = SUPABASE_URL !== '' && SUPABASE_ANON_KEY !== '';
  const b = useMemo(() => (configured ? getClientRuntime() : null), [configured]);
  if (!b) {
    return (
      <Screen>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8 }}>
          <AppText variant="h3">{tr('auth.setupTitle')}</AppText>
          <AppText tone="muted" style={{ textAlign: 'center' }}>
            {tr('auth.setupBody')}
          </AppText>
        </View>
      </Screen>
    );
  }
  return (
    <TarryProvider client={b.runtime.client} queryClient={b.runtime.queryClient}>
      <DataContext.Provider value={b.value}>{children}</DataContext.Provider>
    </TarryProvider>
  );
}

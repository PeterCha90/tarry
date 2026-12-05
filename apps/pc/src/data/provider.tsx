import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { createNative, type NativeApi } from '../native/bridge';
import type { TarryClient } from './ports';

const ClientContext = createContext<TarryClient | null>(null);
const NativeContext = createContext<NativeApi | null>(null);

export interface TarryDataProviderProps {
  client: TarryClient;
  /**
   * Dispose the client when the provider unmounts (mock data, tests). The live client is created once
   * for the whole app and must survive React StrictMode's mount / unmount / mount probe.
   */
  disposeOnUnmount?: boolean;
  children: ReactNode;
}

/** Supplies the data client to every hook. Phase 2 passes the `@tarry/client` instance. */
export function TarryDataProvider({ client, disposeOnUnmount = true, children }: TarryDataProviderProps) {
  useEffect(() => (disposeOnUnmount ? () => client.dispose() : undefined), [client, disposeOnUnmount]);
  return <ClientContext.Provider value={client}>{children}</ClientContext.Provider>;
}

export function useTarryClient(): TarryClient {
  const c = useContext(ClientContext);
  if (!c) throw new Error('useTarryClient must be used inside <TarryDataProvider>');
  return c;
}

export function NativeProvider({ native, children }: { native?: NativeApi; children: ReactNode }) {
  const value = useMemo(() => native ?? null, [native]);
  return <NativeContext.Provider value={value}>{children}</NativeContext.Provider>;
}

export function useNative(): NativeApi {
  const n = useContext(NativeContext);
  if (!n) throw new Error('useNative must be used inside <NativeProvider>');
  return n;
}

/** Resolve the native API once (Tauri or browser stand-in). */
export async function resolveNative(): Promise<NativeApi> {
  return createNative();
}

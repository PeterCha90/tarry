import { TarryProvider, TarryDataProviderContext } from '@tarry/client/react';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { OPEN_SCREEN_EVENT } from './events';
import { createA2uiBridge, type A2uiBridge } from './a2uiProvider';
import type { LiveHandle } from './liveClient';
import type { RuntimeView } from './runtime';
import { useSyncExternalStore } from 'react';

interface LiveContextValue {
  handle: LiveHandle;
  bridge: A2uiBridge;
}

const Ctx = createContext<LiveContextValue | null>(null);

/**
 * Mounts `@tarry/client/react`'s `TarryProvider` (starts Realtime while signed in, invalidates the
 * query cache on DB changes, binds the device session) and the A2UI data provider.
 */
export function LiveProvider({ handle, children }: { handle: LiveHandle; children: ReactNode }) {
  const bridge = useMemo(
    () =>
      createA2uiBridge({
        client: handle.sdk,
        queryClient: handle.queryClient,
        openUrl: (url) => handle.native.openExternal(url),
        openScreen: (screen, params) => window.dispatchEvent(new CustomEvent(OPEN_SCREEN_EVENT, { detail: { screen, params } })),
      }),
    [handle],
  );
  useEffect(() => () => bridge.dispose(), [bridge]);
  const value = useMemo(() => ({ handle, bridge }), [handle, bridge]);
  return (
    <Ctx.Provider value={value}>
      <TarryProvider client={handle.sdk} queryClient={handle.queryClient}>
        <TarryDataProviderContext.Provider value={bridge.sdkProvider}>{children}</TarryDataProviderContext.Provider>
      </TarryProvider>
    </Ctx.Provider>
  );
}

/** `null` outside a live app (mock data, tests). */
export function useLive(): LiveContextValue | null {
  return useContext(Ctx);
}

const NO_RUNTIME = { getSnapshot: () => null, subscribe: () => () => undefined };

/** The runtime sidecar state; `null` when running on mock data. */
export function useRuntimeView(): RuntimeView | null {
  const live = useLive();
  const store = live ? live.handle.runtime : (NO_RUNTIME as unknown as LiveHandle['runtime']);
  return useSyncExternalStore(store.subscribe, store.getSnapshot as () => RuntimeView | null, store.getSnapshot as () => RuntimeView | null);
}

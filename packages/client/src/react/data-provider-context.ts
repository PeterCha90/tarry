import { createContext, useContext, useSyncExternalStore } from 'react';
import type { CoreView, EntityHandle, EntityState, TarryDataProvider } from './data-provider.js';

/** Renderers read the provider from here; the app mounts `<TarryDataProviderContext.Provider value={createTarryDataProvider(...)}>`. */
export const TarryDataProviderContext = createContext<TarryDataProvider | null>(null);

export function useTarryDataProvider(): TarryDataProvider {
  const p = useContext(TarryDataProviderContext);
  if (!p) throw new Error('TarryDataProviderContext is not mounted');
  return p;
}

const NEVER: EntityHandle<never> = {
  subscribe: () => () => undefined,
  getSnapshot: () => ({ status: 'loading', data: null, error: null }),
};

/** Subscribe to an entity handle from a renderer component. `null` handle = nothing to load. */
export function useEntity<T>(handle: EntityHandle<T> | null): EntityState<T> {
  const h = (handle ?? NEVER) as EntityHandle<T>;
  return useSyncExternalStore(h.subscribe, h.getSnapshot, h.getSnapshot);
}

export function useCoreView(): CoreView {
  const h = useTarryDataProvider().core();
  return useSyncExternalStore(h.subscribe, h.getSnapshot, h.getSnapshot);
}

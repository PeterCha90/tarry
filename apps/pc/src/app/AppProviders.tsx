import type { ComponentType, ReactNode } from 'react';
import { SurfaceRendererProvider, type SurfaceRendererProps } from '../components/SurfaceSlot';
import { ToastProvider } from '../components/ui';
import type { LiveHandle } from '../data/live/liveClient';
import { LiveProvider } from '../data/live/LiveContext';
import { NativeProvider, TarryDataProvider } from '../data/provider';
import type { TarryClient } from '../data/ports';
import type { NativeApi } from '../native/bridge';
import { LanguageProvider } from '../i18n/LanguageProvider';
import { ModelNotices } from './ModelNotices';
import { ThemeProvider } from '../theme/ThemeProvider';
import { ThemeSync } from '../theme/ThemeSync';

/** Everything the screens need from context, minus the router (main.tsx / tests add it). */
export function AppProviders({
  client,
  native,
  live,
  surfaceRenderer,
  children,
}: {
  client: TarryClient;
  native: NativeApi;
  /** Live app: mounts `@tarry/client/react` (realtime, query cache) and the A2UI data provider. */
  live?: LiveHandle;
  /** A2UI surface renderer (`LiveSurface`); the placeholder card is used when omitted. */
  surfaceRenderer?: ComponentType<SurfaceRendererProps>;
  children: ReactNode;
}) {
  let tree = (
    <TarryDataProvider client={client} disposeOnUnmount={!live}>
      <ThemeSync />
      <LanguageProvider>
        <ModelNotices />
        {children}
      </LanguageProvider>
    </TarryDataProvider>
  );
  if (surfaceRenderer) tree = <SurfaceRendererProvider renderer={surfaceRenderer}>{tree}</SurfaceRendererProvider>;
  if (live) tree = <LiveProvider handle={live}>{tree}</LiveProvider>;
  return (
    <ThemeProvider>
      <ToastProvider>
        <NativeProvider native={native}>{tree}</NativeProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

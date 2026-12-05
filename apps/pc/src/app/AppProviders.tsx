import type { ReactNode } from 'react';
import { ToastProvider } from '../components/ui';
import { NativeProvider, TarryDataProvider } from '../data/provider';
import type { TarryClient } from '../data/ports';
import type { NativeApi } from '../native/bridge';
import { ThemeProvider } from '../theme/ThemeProvider';

/** Everything the screens need from context, minus the router (main.tsx / tests add it). */
export function AppProviders({ client, native, children }: { client: TarryClient; native: NativeApi; children: ReactNode }) {
  return (
    <ThemeProvider>
      <ToastProvider>
        <NativeProvider native={native}>
          <TarryDataProvider client={client}>{children}</TarryDataProvider>
        </NativeProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

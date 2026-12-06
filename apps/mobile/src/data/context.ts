import { createContext } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type { TarryClient } from '@tarry/client';
import type { RelayClient } from '@tarry/relay/client';
import type { A2uiHost } from './a2uiBridge';
import type { MockControls } from './mock';
import type { TarryPorts } from './ports';

export interface ClientRuntime {
  client: TarryClient;
  queryClient: QueryClient;
  /** Direct relay client (incoming transfers need the file name header); null without `EXPO_PUBLIC_RELAY_URL`. */
  relay: RelayClient | null;
  /** Account file key for decrypting incoming transfers; null without a relay. */
  fileKey: (() => Promise<Uint8Array>) | null;
  host: A2uiHost;
}

export interface DataContextValue {
  ports: TarryPorts;
  /** Only present with the mock adapter (dev toggles). */
  mock: MockControls | null;
  /** Only present with the real adapter. */
  runtime: ClientRuntime | null;
}

export const DataContext = createContext<DataContextValue | null>(null);

import { useContext, useMemo, type ReactNode } from 'react';
import { createMockPorts, type MockControls, type MockOptions } from './mock';
import type { TarryPorts } from './ports';
import { DataContext, type ClientRuntime } from './context';
import { DEV_MOCK_GOOGLE, DEV_MOCK_SIGNED_IN, USE_MOCK } from './env';
import { ClientBackedProvider } from './runtime';

export interface TarryDataProviderProps {
  children: ReactNode;
  /** Inject ports (tests). Without them the app uses `@tarry/client`, or the mock when `EXPO_PUBLIC_TARRY_MOCK=1`. */
  ports?: TarryPorts;
  mockOptions?: MockOptions;
}

export function TarryDataProvider({ children, ports, mockOptions }: TarryDataProviderProps) {
  if (ports || USE_MOCK) return <MockBackedProvider ports={ports} mockOptions={mockOptions}>{children}</MockBackedProvider>;
  return <ClientBackedProvider>{children}</ClientBackedProvider>;
}

function MockBackedProvider({ children, ports, mockOptions }: TarryDataProviderProps) {
  const value = useMemo(() => {
    if (ports) return { ports, mock: null, runtime: null };
    // dev conveniences (design work, demos): EXPO_PUBLIC_MOCK_SIGNED_IN=1, EXPO_PUBLIC_MOCK_GOOGLE=1
    const m = createMockPorts({ signedIn: DEV_MOCK_SIGNED_IN, googleConnected: DEV_MOCK_GOOGLE, pictures: true, ...mockOptions });
    return { ports: m.ports, mock: m.controls, runtime: null };
  }, [ports, mockOptions]);
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('TarryDataProvider is missing');
  return ctx;
}

export function usePorts(): TarryPorts {
  return useData().ports;
}

export function useMockControls(): MockControls | null {
  return useData().mock;
}

/** The `@tarry/client` runtime; null with the mock adapter. */
export function useClientRuntime(): ClientRuntime | null {
  return useData().runtime;
}

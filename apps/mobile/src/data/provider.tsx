import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { createMockPorts, type MockControls, type MockOptions } from './mock';
import type { TarryPorts } from './ports';

interface DataContextValue {
  ports: TarryPorts;
  /** Only present with the mock adapter (dev toggles). */
  mock: MockControls | null;
}

const DataContext = createContext<DataContextValue | null>(null);

export interface TarryDataProviderProps {
  children: ReactNode;
  /** Inject real ports (phase 2: `@tarry/client` adapter). Defaults to the in-memory mock. */
  ports?: TarryPorts;
  mockOptions?: MockOptions;
}

export function TarryDataProvider({ children, ports, mockOptions }: TarryDataProviderProps) {
  const value = useMemo<DataContextValue>(() => {
    if (ports) return { ports, mock: null };
    // Dev conveniences (screenshots, demos): EXPO_PUBLIC_MOCK_SIGNED_IN=1, EXPO_PUBLIC_MOCK_GOOGLE=1.
    const envOptions: MockOptions = {
      signedIn: process.env.EXPO_PUBLIC_MOCK_SIGNED_IN === '1',
      googleConnected: process.env.EXPO_PUBLIC_MOCK_GOOGLE === '1',
    };
    const m = createMockPorts({ ...envOptions, ...mockOptions });
    return { ports: m.ports, mock: m.controls };
  }, [ports, mockOptions]);
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function usePorts(): TarryPorts {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('TarryDataProvider is missing');
  return ctx.ports;
}

export function useMockControls(): MockControls | null {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('TarryDataProvider is missing');
  return ctx.mock;
}

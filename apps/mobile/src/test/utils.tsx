import type { ReactElement } from 'react';
import { render } from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { createMockPorts, type MockOptions } from '@/data/mock';
import { TarryDataProvider } from '@/data/hooks';
import type { TarryPorts } from '@/data/ports';
import { ThemeProvider } from '@/theme';
import { ToastProvider } from '@/ui/Toast';
import { resetAppState } from '@/state/app';

export function getMockRouter() {
  return (globalThis as unknown as { __mockRouter: Record<string, jest.Mock> }).__mockRouter as {
    push: jest.Mock;
    replace: jest.Mock;
    back: jest.Mock;
    navigate: jest.Mock;
    dismissTo: jest.Mock;
  };
}

export function setMockParams(params: Record<string, string>) {
  const target = (globalThis as unknown as { __mockParams: Record<string, string> }).__mockParams;
  for (const k of Object.keys(target)) delete target[k];
  Object.assign(target, params);
}

/** Renders a screen inside theme + toast + the in-memory data adapter (no timers by default). */
export async function renderScreen(ui: ReactElement, options: MockOptions = {}, prepare?: (ports: TarryPorts) => void) {
  resetAppState();
  const mock = createMockPorts({ signedIn: true, streamDelayMs: 0, latencyMs: 0, ...options });
  // screens pick port methods up when they render, so a test that replaces one has to do it before that
  prepare?.(mock.ports);
  const utils = await render(
    <GestureHandlerRootView>
      <ThemeProvider>
        <TarryDataProvider ports={mock.ports}>
          <ToastProvider>{ui}</ToastProvider>
        </TarryDataProvider>
      </ThemeProvider>
    </GestureHandlerRootView>,
  );
  return { ...utils, ports: mock.ports, controls: mock.controls };
}

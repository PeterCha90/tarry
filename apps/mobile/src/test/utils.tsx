import type { ReactElement } from 'react';
import { render } from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { createMockPorts, type MockOptions } from '@/data/mock';
import { TarryDataProvider } from '@/data/hooks';
import type { TarryPorts } from '@/data/ports';
import { ThemeProvider } from '@/theme';
import { ToastProvider } from '@/ui/Toast';
import { resetAppState } from '@/state/app';
import { resetPetPrefs } from '@/features/pet/petPrefs';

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
  resetPetPrefs();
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

/** What the mocked `react-native-webview` (jest.setup.ts) saw: the page's messages go in, the app's scripts come out. */
export const webViewMock = {
  /** The page posts a message to the app (what `window.ReactNativeWebView.postMessage` does). */
  post(message: unknown) {
    const props = (globalThis as unknown as { __webViewMock: { props: { onMessage?: (e: unknown) => void } | null } }).__webViewMock.props;
    if (!props?.onMessage) throw new Error('no web view is mounted (or it has no onMessage)');
    props.onMessage({ nativeEvent: { data: JSON.stringify(message) } });
  },
  /** The props the web view was last rendered with. */
  get props(): Record<string, unknown> {
    return (globalThis as unknown as { __webViewMock: { props: Record<string, unknown> | null } }).__webViewMock.props ?? {};
  },
  /** Every script injected so far, decoded back into the bridge messages they carry. */
  get sent(): { type: string; [key: string]: unknown }[] {
    const injected = (globalThis as unknown as { __webViewMock: { injected: string[] } }).__webViewMock.injected;
    return injected.map((js) => {
      const m = /receive\((".*")\); true;$/s.exec(js);
      if (!m) throw new Error(`not a bridge script: ${js}`);
      return JSON.parse(JSON.parse(m[1]!) as string) as { type: string };
    });
  },
};

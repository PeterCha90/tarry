import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { App } from '../app/App';
import { AppProviders } from '../app/AppProviders';
import { setOnboardingInProgress } from '../app/onboardingFlag';
import { createMockClient, type MockOptions } from '../data/mock/client';
import type { TarryClient } from '../data/ports';
import { createBrowserNative, type NativeApi } from '../native/bridge';

export interface RenderAppOptions {
  route?: string;
  mock?: MockOptions;
  native?: NativeApi;
  client?: TarryClient;
  /** Keep localStorage (simulates an app restart). */
  keepStorage?: boolean;
}

/** Full app (router + providers) on the in-memory adapter. */
export function renderApp(opts: RenderAppOptions = {}) {
  if (!opts.keepStorage) localStorage.clear();
  setOnboardingInProgress(false);
  const client = opts.client ?? createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', googleConnected: true, ...opts.mock });
  const native = opts.native ?? createBrowserNative();
  const user = userEvent.setup();
  const utils = render(
    <AppProviders client={client} native={native}>
      <MemoryRouter initialEntries={[opts.route ?? '/chat']}>
        <App />
      </MemoryRouter>
    </AppProviders>,
  );
  return { ...utils, user, client, native };
}

/** A single element inside the providers (no router/app shell). */
export function renderWithProviders(ui: ReactElement, opts: Omit<RenderAppOptions, 'route'> = {}) {
  const client = opts.client ?? createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', googleConnected: true, ...opts.mock });
  const native = opts.native ?? createBrowserNative();
  const user = userEvent.setup();
  const utils = render(
    <AppProviders client={client} native={native}>
      <MemoryRouter>{ui}</MemoryRouter>
    </AppProviders>,
  );
  return { ...utils, user, client, native };
}

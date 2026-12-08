import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './app/App';
import { AppProviders } from './app/AppProviders';
import { createTarryClient, mockOptionsFromSearch } from './data/client';
import { createNative } from './native/bridge';
// Pretendard ships inside the app (one variable font file), so text looks the same on every computer
import 'pretendard/dist/web/variable/pretendardvariable.css';
import './styles/base.css';
import './styles/app.css';

const MOCK = import.meta.env.VITE_TARRY_MOCK === '1';

function fail(root: HTMLElement, message: string) {
  root.innerHTML = '';
  const p = document.createElement('p');
  p.style.cssText = 'padding:32px;font:15px system-ui;color:#c0392b';
  p.textContent = message;
  root.appendChild(p);
}

async function boot() {
  const root = document.getElementById('root');
  if (!root) throw new Error('#root missing');
  const native = await createNative();

  if (MOCK) {
    const client = createTarryClient({ mock: mockOptionsFromSearch(window.location.search) });
    createRoot(root).render(
      <StrictMode>
        <AppProviders client={client} native={native}>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </AppProviders>
      </StrictMode>,
    );
    return;
  }

  // the live layer (Supabase, A2UI renderer, ...) is only loaded when it is used
  const [{ bootLive }, { LiveSurface }] = await Promise.all([import('./data/live/boot'), import('./components/LiveSurface')]);
  const booted = bootLive(native, import.meta.env as Record<string, string | undefined>);
  if ('error' in booted) return fail(root, booted.error);
  const { handle } = booted;
  createRoot(root).render(
    <StrictMode>
      <AppProviders client={handle.client} native={handle.native} live={handle} surfaceRenderer={LiveSurface}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </AppProviders>
    </StrictMode>,
  );
}

void boot();

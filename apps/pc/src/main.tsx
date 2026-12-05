import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './app/App';
import { AppProviders } from './app/AppProviders';
import { createTarryClient, mockOptionsFromSearch } from './data/client';
import { createNative } from './native/bridge';
import './styles/base.css';
import './styles/app.css';

async function boot() {
  const native = await createNative();
  const client = createTarryClient({ mock: mockOptionsFromSearch(window.location.search) });
  const root = document.getElementById('root');
  if (!root) throw new Error('#root missing');
  createRoot(root).render(
    <StrictMode>
      <AppProviders client={client} native={native}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </AppProviders>
    </StrictMode>,
  );
}

void boot();

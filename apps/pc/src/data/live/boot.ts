import { t as tr } from '../../i18n';
import type { NativeApi } from '../../native/bridge';
import { createLiveClient, readLiveEnv, type LiveHandle } from './liveClient';

/** Live data layer from `VITE_*` env, or an error text when the app is not configured. */
export function bootLive(native: NativeApi, env: Record<string, string | undefined>): { handle: LiveHandle } | { error: string } {
  const cfg = readLiveEnv(env);
  if (!cfg) return { error: tr('boot.notConfigured') };
  const handle = createLiveClient({ env: cfg, native });
  // dev / e2e only: lets Playwright inspect the client
  if (import.meta.env.DEV) (window as unknown as { __tarry?: LiveHandle }).__tarry = handle;
  return { handle };
}

import { describe, expect, it, vi } from 'vitest';
import type { TarryClient as Sdk } from '@tarry/client';
import { createBrowserNative, type RuntimeEvent } from '../../native/bridge';
import { createStore } from '../store';
import { createRuntimeController } from './runtime';
import { DEFAULT_LOCAL_SETTINGS, type LocalSettings } from './platform';

async function readyController(settings: LocalSettings) {
  let emit: (e: RuntimeEvent) => void = () => undefined;
  const native = { ...createBrowserNative(), onRuntimeEvent: async (cb: (e: RuntimeEvent) => void) => { emit = cb; return () => undefined; } };
  const sdk = {
    supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'a', refresh_token: 'r' } } }) } },
    auth: { onAuthStateChange: () => () => undefined },
    live: { ingest: () => undefined },
  } as unknown as Sdk;
  const calls: Array<Record<string, unknown>> = [];
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    calls.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as unknown as typeof fetch;
  const store = createStore(settings);
  const rt = createRuntimeController({
    native: native as never,
    sdk,
    supabaseUrl: 'http://x',
    anonKey: 'k',
    settings: store,
    getDeviceId: () => 'dev',
    onRevoked: () => undefined,
    fetchImpl,
    EventSourceImpl: class { close() {} } as never,
  });
  await rt.attach();
  emit({ kind: 'status', status: { type: 'ready', port: 1234, controlToken: 'tok' } });
  await vi.waitFor(() => expect(rt.getSnapshot().phase).toBe('ready'));
  return { rt, store, calls };
}

describe('runtime config', () => {
  it('reload_config carries the write switch and the workspaces', async () => {
    const { rt, store, calls } = await readyController({ ...DEFAULT_LOCAL_SETTINGS, workspaceFolders: ['/w'] });
    store.set({ ...store.getSnapshot(), allowWrites: false });
    await rt.reloadConfig();
    expect(calls.at(-1)).toEqual({ action: 'reload_config', config: { workspaces: ['/w'], engines: { allowWrites: false } } });
  });

  it('control sends the catalog commands as given', async () => {
    const { rt, calls } = await readyController(DEFAULT_LOCAL_SETTINGS);
    await rt.control({ action: 'catalog_get' });
    expect(calls.at(-1)).toEqual({ action: 'catalog_get' });
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { TarryClient as Sdk } from '@tarry/client';
import { createBrowserNative, type RuntimeEvent } from '../../native/bridge';
import { createStore } from '../store';
import { createRuntimeController } from './runtime';
import { createAllowWritesSetter, createCatalogPort } from './localControls';
import { DEFAULT_LOCAL_SETTINGS, type LocalSettings } from './platform';

async function readyController(settings: LocalSettings, nativeOver: Record<string, unknown> = {}, fail = false) {
  let emit: (e: RuntimeEvent) => void = () => undefined;
  const native = { ...createBrowserNative(), ...nativeOver, onRuntimeEvent: async (cb: (e: RuntimeEvent) => void) => { emit = cb; return () => undefined; } };
  const sdk = {
    supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'a', refresh_token: 'r' } } }) } },
    auth: { onAuthStateChange: () => () => undefined },
    live: { ingest: () => undefined },
  } as unknown as Sdk;
  const calls: Array<Record<string, unknown>> = [];
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    calls.push(JSON.parse(String(init?.body)));
    if (fail) return new Response(JSON.stringify({ ok: false, error: 'boom' }), { status: 500 });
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
  return { rt, store, calls, setFail: (v: boolean) => { fail = v; } };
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

  it('the start config carries engines.allowWrites', async () => {
    let started: Record<string, unknown> | null = null;
    const runtimeStart = vi.fn(async (cfg: Record<string, unknown>) => { started = cfg; return undefined as never; });
    const { rt, store } = await readyController({ ...DEFAULT_LOCAL_SETTINGS, allowWrites: false }, { runtimeStart });
    await rt.stop();
    store.set({ ...store.getSnapshot(), allowWrites: false });
    await rt.start();
    expect(started).toMatchObject({ engines: { allowWrites: false } });
  });
});

describe('live catalog port', () => {
  const spec = { type: 'http', url: 'https://x.test/mcp', headers: { A: 'b' } } as const;

  it('sends the exact control body for every method', async () => {
    const { rt, calls } = await readyController(DEFAULT_LOCAL_SETTINGS);
    const port = createCatalogPort(rt);
    const last = () => calls.at(-1);
    await port.get().catch(() => undefined);
    expect(last()).toEqual({ action: 'catalog_get' });
    await port.installSkill('/p');
    expect(last()).toEqual({ action: 'skill_install', source: '/p' });
    await port.installSkill('/p', true);
    expect(last()).toEqual({ action: 'skill_install', source: '/p', replace: true });
    await port.removeSkill('s');
    expect(last()).toEqual({ action: 'skill_remove', name: 's' });
    await port.addMcp('m', spec);
    expect(last()).toEqual({ action: 'mcp_add', name: 'm', server: spec });
    await port.addMcp('m', spec, true);
    expect(last()).toEqual({ action: 'mcp_add', name: 'm', server: spec, replace: true });
    await port.removeMcp('m');
    expect(last()).toEqual({ action: 'mcp_remove', name: 'm' });
    await port.setEnabled('skill', 's', false);
    expect(last()).toEqual({ action: 'catalog_set_enabled', kind: 'skill', name: 's', enabled: false });
    await port.importFound('mcp', 'g');
    expect(last()).toEqual({ action: 'catalog_import', kind: 'mcp', name: 'g' });
  });
});

// the setter and the controller must share one store, as they do in the live client
const patchable = (store: ReturnType<typeof createStore<LocalSettings>>) => ({
  getSnapshot: store.getSnapshot,
  patch: (p: Partial<LocalSettings>) => store.set({ ...store.getSnapshot(), ...p }),
});

describe('allow writes setter', () => {
  it('stores the value and sends reload_config with engines.allowWrites false', async () => {
    const { rt, store, calls } = await readyController(DEFAULT_LOCAL_SETTINGS);
    const settings = patchable(store);
    await createAllowWritesSetter(settings, rt)(false);
    expect(settings.getSnapshot().allowWrites).toBe(false);
    expect(calls.at(-1)).toMatchObject({ action: 'reload_config', config: { engines: { allowWrites: false } } });
  });

  it('rolls back and rejects when the runtime refuses', async () => {
    const { rt, store, setFail } = await readyController(DEFAULT_LOCAL_SETTINGS);
    const settings = patchable(store);
    setFail(true);
    await expect(createAllowWritesSetter(settings, rt)(false)).rejects.toThrow('boom');
    expect(settings.getSnapshot().allowWrites).toBe(true);
  });
});

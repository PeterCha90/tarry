import { describe, expect, it, vi } from 'vitest';
import type { TarryClient as Sdk } from '@tarry/client';
import { createBrowserNative, type RuntimeEvent } from '../../native/bridge';
import { createStore } from '../store';
import { createRuntimeController, engineOptionConfig } from './runtime';
import { createAllowWritesSetter, createCatalogPort, createEngineOptionSetter, createForceRelease, createGmailPort } from './localControls';
import { DEFAULT_LOCAL_SETTINGS, type LocalSettings } from './platform';

async function readyController(settings: LocalSettings, nativeOver: Record<string, unknown> = {}, fail = false, extra: Record<string, unknown> = {}) {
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
    ...extra,
  });
  await rt.attach();
  emit({ kind: 'status', status: { type: 'ready', port: 1234, controlToken: 'tok' } });
  await vi.waitFor(() => expect(rt.getSnapshot().phase).toBe('ready'));
  return { rt, store, calls, emit: (e: RuntimeEvent) => emit(e), setFail: (v: boolean) => { fail = v; } };
}

describe('runtime config', () => {
  it('reload_config carries the write switch and the workspaces', async () => {
    const { rt, store, calls } = await readyController({ ...DEFAULT_LOCAL_SETTINGS, workspaceFolders: ['/w'] });
    store.set({ ...store.getSnapshot(), allowWrites: false });
    await rt.reloadConfig();
    expect(calls.at(-1)).toEqual({
      action: 'reload_config',
      // unset model and thinking settings go as null: the running runtime returns to its defaults
      config: { workspaces: ['/w'], engines: { allowWrites: false, claudeModel: null, claudeWikiModel: null, claudeLightModel: null, claudeEffort: null, codexModel: null, codexWikiModel: null, codexLightModel: null, codexEffort: null, ollamaModel: null, ollamaThink: null } },
    });
  });

  it('hands the runtime a fresh login when it reports session_lost', async () => {
    const { calls, emit } = await readyController(DEFAULT_LOCAL_SETTINGS);
    emit({ kind: 'status', status: { type: 'error', code: 'session_lost', message: 'lost', fatal: false } });
    await vi.waitFor(() => expect(calls.at(-1)).toEqual({ action: 'reload_config', config: { session: { accessToken: 'a', refreshToken: 'r' } } }));
  });

  it('forwards model_unavailable lines to onModelStatus and calls onReady after ready', async () => {
    const onModelStatus = vi.fn();
    const onReady = vi.fn();
    const { emit } = await readyController(DEFAULT_LOCAL_SETTINGS, {}, false, { onModelStatus, onReady });
    expect(onReady).toHaveBeenCalledTimes(1);
    const line = { type: 'error', code: 'model_unavailable', message: 'gone', fatal: false, engine: 'codex', model: 'm', slot: 'wiki' };
    emit({ kind: 'status', status: line });
    await vi.waitFor(() => expect(onModelStatus).toHaveBeenCalledWith(line));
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

describe('gmail', () => {
  async function startConfig(extra: Record<string, unknown>) {
    let started: Record<string, unknown> | null = null;
    const runtimeStart = vi.fn(async (cfg: Record<string, unknown>) => { started = cfg; return undefined as never; });
    const { rt } = await readyController(DEFAULT_LOCAL_SETTINGS, { runtimeStart }, false, extra);
    await rt.stop();
    await rt.start();
    return started as Record<string, unknown> | null;
  }

  it('the start config carries google only when both client values are set', async () => {
    expect(await startConfig({ googleDesktopClientId: 'id', googleDesktopClientSecret: 'sec' })).toMatchObject({ google: { desktopClientId: 'id', desktopClientSecret: 'sec' } });
    expect(await startConfig({ googleDesktopClientId: 'id' })).not.toHaveProperty('google');
    expect(await startConfig({ googleDesktopClientId: '', googleDesktopClientSecret: '' })).not.toHaveProperty('google');
    expect(await startConfig({})).not.toHaveProperty('google');
  });

  it('tells the runtime where the file relay is, so the agent can put files into 저장소', async () => {
    expect(await startConfig({ relayUrl: 'https://relay.example' })).toMatchObject({ relayUrl: 'https://relay.example' });
    expect(await startConfig({})).not.toHaveProperty('relayUrl');
  });

  it('the port sends gmail_status / gmail_connect / gmail_disconnect and opens the auth url', async () => {
    const control = vi.fn(async (cmd: Record<string, unknown>) => {
      if (cmd.action === 'gmail_status') return { ok: true, configured: true, connected: true, email: 'a@b.c' };
      if (cmd.action === 'gmail_connect') return { ok: true, authUrl: 'https://accounts.google.com/x' };
      return { ok: true };
    });
    const open = vi.fn(async () => undefined);
    const port = createGmailPort({ control, onEvent: () => () => undefined }, open);
    expect(await port.status()).toEqual({ configured: true, connected: true, email: 'a@b.c' });
    await port.connect();
    expect(open).toHaveBeenCalledWith('https://accounts.google.com/x');
    await port.disconnect();
    expect(control.mock.calls.map((c) => c[0])).toEqual([{ action: 'gmail_status' }, { action: 'gmail_connect' }, { action: 'gmail_disconnect' }]);
  });

  it('status is null when the runtime is not reachable, and events reach subscribers', async () => {
    let listener: (p: unknown) => void = () => undefined;
    const port = createGmailPort({ control: async () => { throw new Error('not running'); }, onEvent: (cb) => { listener = cb; return () => undefined; } }, async () => undefined);
    expect(await port.status()).toBeNull();
    const got: unknown[] = [];
    port.subscribe((s) => got.push(s));
    listener({ type: 'gmail_status', configured: true, connected: false });
    listener({ type: 'other' });
    expect(got).toEqual([{ configured: true, connected: false }]);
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

describe('engine model and thinking', () => {
  it('stores the choice per engine and tells the running runtime', async () => {
    const { rt, store, calls } = await readyController(DEFAULT_LOCAL_SETTINGS);
    const settings = patchable(store);
    const set = createEngineOptionSetter(settings, rt);
    await set('claude-code', { model: 'sonnet' });
    await set('claude-code', { thinking: 'high' });
    await set('ollama', { thinking: 'off' });
    expect(settings.getSnapshot().engineOptions).toEqual({ 'claude-code': { model: 'sonnet', thinking: 'high' }, ollama: { thinking: 'off' } });
    expect(calls.at(-1)).toMatchObject({ action: 'reload_config', config: { engines: { claudeModel: 'sonnet', claudeEffort: 'high', codexModel: null, ollamaThink: false } } });
    await set('claude-code', { model: null });
    expect(settings.getSnapshot().engineOptions['claude-code']).toEqual({ thinking: 'high' });
    expect(calls.at(-1)).toMatchObject({ config: { engines: { claudeModel: null, claudeEffort: 'high' } } });
  });

  it('rolls back when the runtime refuses', async () => {
    const { rt, store, setFail } = await readyController(DEFAULT_LOCAL_SETTINGS);
    const settings = patchable(store);
    setFail(true);
    await expect(createEngineOptionSetter(settings, rt)('codex', { model: 'x' })).rejects.toThrow('boom');
    expect(settings.getSnapshot().engineOptions).toEqual({});
  });

  it('maps the wiki and light models of both engines', () => {
    expect(engineOptionConfig({ 'claude-code': { wikiModel: 'w', lightModel: ' l ' }, codex: { wikiModel: 'cw' } }, undefined, true)).toMatchObject({
      claudeWikiModel: 'w', claudeLightModel: 'l', codexWikiModel: 'cw', codexLightModel: null, claudeModel: null,
    });
    expect(engineOptionConfig({}, undefined, false)).not.toHaveProperty('claudeWikiModel');
  });

  it('sets and clears wikiModel and lightModel', async () => {
    const { rt, store, calls } = await readyController(DEFAULT_LOCAL_SETTINGS);
    const settings = patchable(store);
    const set = createEngineOptionSetter(settings, rt);
    await set('codex', { wikiModel: ' a ', lightModel: 'b' });
    expect(settings.getSnapshot().engineOptions.codex).toEqual({ wikiModel: 'a', lightModel: 'b' });
    expect(calls.at(-1)).toMatchObject({ config: { engines: { codexWikiModel: 'a', codexLightModel: 'b' } } });
    await set('codex', { wikiModel: null });
    expect(settings.getSnapshot().engineOptions.codex).toEqual({ lightModel: 'b' });
    expect(calls.at(-1)).toMatchObject({ config: { engines: { codexWikiModel: null, codexLightModel: 'b' } } });
  });

  it('the start config leaves unset values out and drops a level the engine does not have', () => {
    expect(engineOptionConfig({ codex: { model: ' m ', thinking: 'max' } }, undefined, false)).toEqual({ codexModel: 'm' });
    expect(engineOptionConfig({}, 'llama3', false)).toEqual({ ollamaModel: 'llama3' });
  });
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

describe('force release of a lost Core PC', () => {
  it('checks the emailed code before it asks for the release', async () => {
    const order: string[] = [];
    const sdk = {
      auth: { completeReauth: async ({ code }: { code: string }) => { order.push(`code:${code}`); } },
      devices: { forceReleaseCore: async () => { order.push('release'); return { deviceId: 'd' }; } },
    };
    await createForceRelease(sdk as never)({ password: 'pw', code: '206386' });
    expect(order).toEqual(['code:206386', 'release']);
  });

  it('does not ask for the release when the code is wrong', async () => {
    const release = vi.fn();
    const sdk = { auth: { completeReauth: async () => { throw new Error('invalid_otp'); } }, devices: { forceReleaseCore: release } };
    await expect(createForceRelease(sdk as never)({ password: 'pw', code: '000000' })).rejects.toThrow('invalid_otp');
    expect(release).not.toHaveBeenCalled();
  });
});

describe('revoked status line', () => {
  it('reads not_core as AI being off here: stopped, and nobody is signed out', async () => {
    const onRevoked = vi.fn();
    const onNotCore = vi.fn();
    const { rt, emit } = await readyController(DEFAULT_LOCAL_SETTINGS, {}, false, { onRevoked, onNotCore });
    emit({ kind: 'status', status: { type: 'revoked', reason: 'not_core', deviceId: 'dev' } });
    emit({ kind: 'exit', code: 0, expected: false });
    await vi.waitFor(() => expect(rt.getSnapshot().phase).toBe('stopped'));
    expect(rt.getSnapshot().revokedReason).toBeNull();
    expect(onRevoked).not.toHaveBeenCalled();
    expect(onNotCore).toHaveBeenCalledTimes(1);
  });

  it('keeps the other reasons as revoked', async () => {
    const onRevoked = vi.fn();
    const { rt, emit } = await readyController(DEFAULT_LOCAL_SETTINGS, {}, false, { onRevoked });
    emit({ kind: 'status', status: { type: 'revoked', reason: 'revoked_at', deviceId: 'dev' } });
    await vi.waitFor(() => expect(rt.getSnapshot().phase).toBe('revoked'));
    expect(onRevoked).toHaveBeenCalledWith({ reason: 'revoked_at', deviceId: 'dev' });
  });
});

/**
 * Runtime sidecar lifecycle for the Core PC (apps/runtime README):
 *  - builds the runtime's config (Supabase session, device id, workspace allowlist) and starts the
 *    sidecar through Rust (which adds the keychain secrets),
 *  - follows the NDJSON status lines (booting / ready / session / error / revoked / stopped),
 *  - connects to the local SSE `/events` so AG-UI reaches this PC without the Realtime round trip,
 *  - keeps the webview's and the runtime's Supabase sessions in sync (one refresh token family),
 *  - `POST /control` for engine switching, config reloads and shutdown.
 */
import type { TarryClient as Sdk } from '@tarry/client';
import type { Engine } from '@tarry/shared';
import { t as tr } from '../../i18n';
import type { NativeApi, NativeUnsubscribe, RuntimeEvent, RuntimeSnapshot } from '../../native/bridge';
import type { EngineOptions, Store } from '../ports';
import { createStore } from '../store';
import type { LocalSettings } from './platform';

export type RuntimePhase = 'stopped' | 'starting' | 'ready' | 'error' | 'revoked';

export interface RuntimeView {
  phase: RuntimePhase;
  port: number | null;
  /** Last fatal / startup error (Korean-friendly text from the runtime or Rust). */
  error: string | null;
  /** Why this device was released (`revoked` status line). */
  revokedReason: string | null;
  /** The local SSE stream is connected. */
  sseConnected: boolean;
  /** Most recent runtime log lines (stderr + non-JSON stdout). */
  logs: string[];
}

export const INITIAL_RUNTIME_VIEW: RuntimeView = {
  phase: 'stopped',
  port: null,
  error: null,
  revokedReason: null,
  sseConnected: false,
  logs: [],
};

export interface RuntimeControllerDeps {
  native: NativeApi;
  sdk: Sdk;
  supabaseUrl: string;
  anonKey: string;
  settings: Store<LocalSettings>;
  getDeviceId(): string | null;
  /** Called when the runtime reports `revoked`: forget the device id and refresh the device list. */
  onRevoked(info: { reason: string | null; deviceId: string | null }): void;
  /** The runtime left because this PC is no longer the Core (AI was turned off). */
  onNotCore?(): void;
  /** The file relay: the runtime uploads there when the agent puts files into 저장소 (save_to_storage). */
  relayUrl?: string;
  /** Optional Ollama model override (dev / e2e). */
  ollamaModel?: string;
  /** Google Desktop OAuth client for Gmail; both must be set for the runtime to offer Gmail. */
  googleDesktopClientId?: string;
  googleDesktopClientSecret?: string;
  /** True when memory is switched on for this Core (devices.memory_enabled). ai-memory is then
   *  started before the runtime, because Rust hands the runtime the memory URL only at start. */
  memoryWanted?(): boolean;
  /** How long start() waits for ai-memory to become ready (ms). */
  memoryWaitMs?: number;
  /** `models` and `model_unavailable` status lines, for the model catalog store. */
  onModelStatus?(line: Record<string, unknown>): void;
  /** The runtime is up and the control port is set. */
  onReady?(): void;
  EventSourceImpl?: typeof EventSource;
  fetchImpl?: typeof fetch;
}

export interface RuntimeController extends Store<RuntimeView> {
  start(): Promise<void>;
  stop(): Promise<void>;
  restart(): Promise<void>;
  /** This PC no longer runs the AI: stop ai-memory too. The next start brings it back when wanted. */
  stopMemory(): Promise<void>;
  /** `POST /control`. Rejects when the runtime is not running or refuses. */
  control(cmd: Record<string, unknown>): Promise<Record<string, unknown>>;
  switchEngine(engine: Engine): Promise<void>;
  /** Push changed settings (workspace allowlist, write access) into the running runtime. */
  reloadConfig(): Promise<void>;
  /** Raw SSE payloads (already parsed) that are not chat events, e.g. `gmail_status`. */
  onEvent(cb: (payload: unknown) => void): () => void;
  /** Wire up native events; resolves once the first status snapshot was applied. */
  attach(): Promise<void>;
  /** The `RuntimeSnapshot` shape the UI already knows. */
  snapshot(): RuntimeSnapshot;
  dispose(): void;
}

const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const CODEX_EFFORTS = ['low', 'medium', 'high'];

/**
 * The runtime's names for the model and thinking settings. On a reload an unset value is sent as null, which
 * takes the running runtime back to its default; the start config just leaves it out.
 */
export function engineOptionConfig(options: EngineOptions | undefined, ollamaFallback: string | undefined, forReload: boolean): Record<string, unknown> {
  const o = options ?? {};
  const model = (v: string | undefined) => v?.trim() || undefined;
  const oneOf = (v: string | undefined, allowed: string[]) => (v && allowed.includes(v) ? v : undefined);
  const think = o.ollama?.thinking;
  const values: Record<string, unknown> = {
    claudeModel: model(o['claude-code']?.model),
    claudeEffort: oneOf(o['claude-code']?.thinking, CLAUDE_EFFORTS),
    claudeWikiModel: model(o['claude-code']?.wikiModel),
    claudeLightModel: model(o['claude-code']?.lightModel),
    codexModel: model(o.codex?.model),
    codexWikiModel: model(o.codex?.wikiModel),
    codexLightModel: model(o.codex?.lightModel),
    codexEffort: oneOf(o.codex?.thinking, CODEX_EFFORTS),
    ollamaModel: model(o.ollama?.model) ?? ollamaFallback,
    ollamaThink: think === 'on' ? true : think === 'off' ? false : undefined,
  };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (v !== undefined) out[k] = v;
    else if (forReload) out[k] = null;
  }
  return out;
}

export function createRuntimeController(deps: RuntimeControllerDeps): RuntimeController {
  const { native, sdk } = deps;
  const store = createStore<RuntimeView>(INITIAL_RUNTIME_VIEW);
  const fetchImpl = deps.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  let control: { port: number; token: string } | null = null;
  let es: EventSource | null = null;
  let offNative: NativeUnsubscribe | null = null;
  let offAuth: (() => void) | null = null;
  let lastSyncedRefresh: string | null = null;
  let attached = false;
  let offMemory: NativeUnsubscribe | null = null;
  /** mcpUrl of ai-memory when the running runtime was started (null = started without memory). */
  let runtimeMemoryUrl: string | null = null;

  let memoryBooted = false;

  /** Start ai-memory when it is wanted and wait (bounded) until it is ready or has failed.
   *  Only on the first start since this PC runs the AI: later the Settings switch owns it, and a
   *  restart caused by switching memory off must not switch it back on from a stale device row. */
  async function ensureMemory(): Promise<void> {
    if (memoryBooted) return;
    memoryBooted = true;
    if (!deps.memoryWanted?.()) return;
    try {
      let snap = await native.memoryStart();
      const deadline = Date.now() + (deps.memoryWaitMs ?? 20_000);
      while (snap.status === 'starting' && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 250));
        snap = await native.memoryStatus();
      }
      if (snap.status !== 'ready') log(`ai-memory: ${snap.status}${snap.message ? ` (${snap.message})` : ''}`);
    } catch (e) {
      log(`ai-memory start failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const set = (patch: Partial<RuntimeView>) => store.set({ ...store.getSnapshot(), ...patch });
  const log = (line: string) => set({ logs: [...store.getSnapshot().logs, line].slice(-60) });

  function closeSse() {
    es?.close();
    es = null;
    set({ sseConnected: false });
  }

  const eventListeners = new Set<(payload: unknown) => void>();

  function openSse(port: number, token: string) {
    closeSse();
    const Impl = deps.EventSourceImpl ?? (typeof EventSource === 'undefined' ? undefined : EventSource);
    if (!Impl) return;
    const source = new Impl(`http://127.0.0.1:${port}/events?token=${encodeURIComponent(token)}`);
    source.onopen = () => set({ sseConnected: true });
    source.onerror = () => set({ sseConnected: false });
    source.onmessage = (m) => {
      try {
        const payload: unknown = JSON.parse(String(m.data));
        for (const cb of [...eventListeners]) {
          try { cb(payload); } catch { /* a listener must not break the stream */ }
        }
        sdk.live.ingest(payload as never);
      } catch {
        /* ignore a malformed frame */
      }
    };
    es = source;
  }

  async function buildConfig(): Promise<Record<string, unknown>> {
    const { data } = await sdk.supabase.auth.getSession();
    const session = data.session;
    if (!session) throw new Error(tr('runtime.signInRequired'));
    const deviceId = deps.getDeviceId();
    if (!deviceId) throw new Error(tr('runtime.notRegistered'));
    const s = deps.settings.getSnapshot();
    lastSyncedRefresh = session.refresh_token;
    const googleId = deps.googleDesktopClientId?.trim();
    const googleSecret = deps.googleDesktopClientSecret?.trim();
    return {
      supabase: { url: deps.supabaseUrl, anonKey: deps.anonKey },
      session: { accessToken: session.access_token, refreshToken: session.refresh_token },
      device: { id: deviceId },
      engines: {
        ...(s.defaultEngine ? { defaultEngine: s.defaultEngine } : {}),
        ...engineOptionConfig(s.engineOptions, deps.ollamaModel, false),
        allowWrites: s.allowWrites,
      },
      workspaces: s.workspaceFolders,
      ...(deps.relayUrl ? { relayUrl: deps.relayUrl } : {}),
      http: { allowedOrigins: typeof window === 'undefined' ? [] : [window.location.origin] },
      ...(googleId && googleSecret ? { google: { desktopClientId: googleId, desktopClientSecret: googleSecret } } : {}),
      logLevel: 'info',
    };
  }

  async function pushSession(): Promise<void> {
    try {
      const { data } = await sdk.supabase.auth.getSession();
      const session = data.session;
      if (!session) return; // signed out here too: the sign-in screen takes over
      lastSyncedRefresh = session.refresh_token;
      await sendControl({
        action: 'reload_config',
        config: { session: { accessToken: session.access_token, refreshToken: session.refresh_token } },
      });
    } catch (e) {
      log(`session recovery failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function onStatus(status: Record<string, unknown>) {
    switch (status.type) {
      case 'booting':
        set({ phase: 'starting', error: null });
        break;
      case 'ready': {
        const port = Number(status.port);
        const token = String(status.controlToken ?? '');
        control = { port, token };
        set({ phase: 'ready', port, error: null, revokedReason: null });
        openSse(port, token);
        deps.onReady?.();
        break;
      }
      case 'models':
        deps.onModelStatus?.(status);
        break;
      case 'session': {
        const access = String(status.accessToken ?? '');
        const refresh = String(status.refreshToken ?? '');
        if (!access || !refresh || refresh === lastSyncedRefresh) break;
        lastSyncedRefresh = refresh;
        await sdk.supabase.auth.setSession({ access_token: access, refresh_token: refresh }).catch(() => undefined);
        break;
      }
      case 'error':
        if (status.fatal) set({ phase: 'error', error: String(status.message ?? tr('runtime.error')) });
        else {
          log(`error ${String(status.code ?? '')}: ${String(status.message ?? '')}`);
          if (status.code === 'model_unavailable') deps.onModelStatus?.(status);
          // the runtime's login died (a refresh that failed after sleep): give it this window's current one
          if (status.code === 'session_lost') void pushSession();
        }
        break;
      case 'revoked': {
        closeSse();
        control = null;
        const reason = String(status.reason ?? '');
        if (reason === 'not_core') {
          // a demotion, not a release: nothing is forgotten and AI can be turned on again
          // told first: subscribers of the phase change must already know not to start it again
          deps.onNotCore?.();
          set({ phase: 'stopped', port: null, revokedReason: null, error: null });
          void native.runtimeStop().catch(() => undefined);
          break;
        }
        set({ phase: 'revoked', port: null, revokedReason: reason || null, error: null });
        deps.onRevoked({ reason: reason || null, deviceId: typeof status.deviceId === 'string' ? status.deviceId : null });
        // the process is already exiting; make sure the Rust side is clean
        void native.runtimeStop().catch(() => undefined);
        break;
      }
      case 'stopped':
        if (store.getSnapshot().phase !== 'revoked') set({ phase: 'stopped', port: null });
        break;
      default:
        break; // `state`: shared state arrives through SSE / Realtime
    }
  }

  function onNativeEvent(e: RuntimeEvent) {
    if (e.kind === 'status') void onStatus(e.status);
    else if (e.kind === 'log') log(e.line);
    else if (e.kind === 'exit') {
      closeSse();
      control = null;
      const cur = store.getSnapshot();
      if (cur.phase === 'revoked') return;
      if (e.code === 3) {
        set({ phase: 'revoked', port: null });
      } else if (e.expected || e.code === 0) {
        set({ phase: 'stopped', port: null });
      } else {
        set({ phase: 'error', port: null, error: cur.error ?? tr('runtime.exited', { code: e.code ?? '?' }) });
      }
    }
  }

  async function sendControl(cmd: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!control) throw new Error(tr('runtime.notRunning'));
    const res = await fetchImpl(`http://127.0.0.1:${control.port}/control`, {
      method: 'POST',
      headers: { authorization: `Bearer ${control.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(cmd),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || body.ok === false) throw new Error(typeof body.error === 'string' ? body.error : `control ${res.status}`);
    return body;
  }

  const api: RuntimeController = {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,

    onEvent(cb) {
      eventListeners.add(cb);
      return () => { eventListeners.delete(cb); };
    },

    async attach() {
      if (attached) return;
      attached = true;
      offNative = await native.onRuntimeEvent(onNativeEvent);
      // ai-memory switched on/off while the runtime runs: restart it so it gets (or drops) the memory URL
      offMemory = await native.onMemoryEvent((m) => {
        const url = m.status === 'ready' ? m.mcpUrl : null;
        if (m.status === 'starting' || url === runtimeMemoryUrl) return;
        if (store.getSnapshot().phase !== 'ready') return;
        log(url ? 'ai-memory ready: restarting runtime' : 'ai-memory stopped: restarting runtime');
        void api.restart().catch((e) => log(`restart failed: ${e instanceof Error ? e.message : String(e)}`));
      });
      // adopt a runtime that is already running (webview reload while the sidecar lives on)
      const snap = await native.runtimeStatus();
      if (snap.revoked) void onStatus(snap.revoked);
      else if (snap.running && snap.ready) void onStatus(snap.ready);
      else if (snap.running) set({ phase: 'starting' });
      offAuth = sdk.auth.onAuthStateChange((event, session) => {
        if (event !== 'TOKEN_REFRESHED' || !session || store.getSnapshot().phase !== 'ready') return;
        if (session.refresh_token === lastSyncedRefresh) return;
        lastSyncedRefresh = session.refresh_token;
        void sendControl({
          action: 'reload_config',
          config: { session: { accessToken: session.access_token, refreshToken: session.refresh_token } },
        }).catch((e) => log(`session sync failed: ${e instanceof Error ? e.message : String(e)}`));
      });
    },

    async start() {
      const cur = store.getSnapshot();
      if (cur.phase === 'starting' || cur.phase === 'ready') return;
      set({ phase: 'starting', error: null, revokedReason: null });
      try {
        await ensureMemory();
        const mem = await native.memoryStatus().catch(() => null);
        runtimeMemoryUrl = mem?.status === 'ready' ? mem.mcpUrl : null;
        await native.runtimeStart(await buildConfig());
      } catch (e) {
        set({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    },

    async stop() {
      if (control) {
        await sendControl({ action: 'shutdown' }).catch(() => undefined);
        await new Promise((r) => setTimeout(r, 300));
      }
      closeSse();
      control = null;
      await native.runtimeStop().catch(() => undefined);
      if (store.getSnapshot().phase !== 'revoked') set({ phase: 'stopped', port: null });
    },

    async restart() {
      await api.stop();
      await api.start();
    },

    async stopMemory() {
      memoryBooted = false;
      // cleared first: this stop must not make the memory listener restart the runtime
      runtimeMemoryUrl = null;
      await native.memoryStop().catch((e) => log(`ai-memory stop failed: ${e instanceof Error ? e.message : String(e)}`));
    },

    control: sendControl,

    async switchEngine(engine) {
      await sendControl({ action: 'switch_engine', engine });
    },

    async reloadConfig() {
      if (store.getSnapshot().phase !== 'ready') return;
      const cfg = await buildConfig();
      const s = deps.settings.getSnapshot();
      // the secrets are Rust-owned and already in the running process; send only what can change here
      await sendControl({ action: 'reload_config', config: { workspaces: cfg.workspaces, engines: { allowWrites: s.allowWrites, ...engineOptionConfig(s.engineOptions, deps.ollamaModel, true) } } });
    },

    snapshot(): RuntimeSnapshot {
      const v = store.getSnapshot();
      const state = v.phase === 'revoked' ? 'stopped' : v.phase;
      return { state, running: v.phase === 'starting' || v.phase === 'ready', lastStatus: null };
    },

    dispose() {
      closeSse();
      offNative?.();
      offMemory?.();
      offAuth?.();
    },
  };
  return api;
}

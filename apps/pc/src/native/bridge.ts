/**
 * Native seam. Everything the UI needs from the Tauri side goes through `NativeApi`.
 * - `createTauriNative()` talks to Rust (`invoke`) and Tauri plugins.
 * - `createBrowserNative()` is a pure-JS stand-in so the app (and tests/screenshots) run in a
 *   plain browser. It never persists secrets.
 */
import { t as tr } from '../i18n';
import { generateKeyPair, isOfferedEngine, publicKeyFromSecret, type Engine, type MemoryStatus } from '@tarry/shared';
import { PET_DID_EVENT, PET_LOOK_EVENT, type PetDid, type PetLook } from '../pet/petMessages';
import type { PetArea } from '../pet/workArea';

export interface EngineInfo {
  id: Engine;
  installed: boolean;
  path: string | null;
  version: string | null;
  reachable: boolean | null;
}

export interface RecoveryKeyView {
  groups: string[];
  /** 0-based, ascending: the two groups the user must re-type. */
  challenge: [number, number];
}

export type RuntimeState = 'stopped' | 'starting' | 'ready' | 'error' | 'revoked';

export interface RuntimeSnapshot {
  state: RuntimeState;
  running: boolean;
  lastStatus: Record<string, unknown> | null;
  /** The runtime's `ready` line (port, mcpPort, controlToken), kept by Rust for reloads. */
  ready?: Record<string, unknown> | null;
  /** The runtime's `revoked` line: this device was released. */
  revoked?: Record<string, unknown> | null;
}

export type RuntimeEvent =
  | { kind: 'status'; status: Record<string, unknown> }
  | { kind: 'event'; event: Record<string, unknown> }
  | { kind: 'log'; stream: string; line: string }
  | { kind: 'exit'; code: number | null; expected: boolean };

export interface MemorySnapshot {
  status: 'unavailable' | 'off' | 'starting' | 'ready' | 'error';
  port: number | null;
  mcpUrl: string | null;
  binary: string | null;
  message: string | null;
}

/** App icon source: one of the 10 dog presets, or the bytes of an uploaded image. */
export type AppIconSpec = { presetId: string } | { imageBytes: Uint8Array };

export type NativeUnsubscribe = () => void;

export interface NativeApi {
  readonly kind: 'tauri' | 'browser';
  platform(): Promise<'macos' | 'windows'>;

  // keychain (values are never read back into JS)
  engineKeyExists(engine: Engine): Promise<boolean>;
  setEngineKey(engine: Engine, value: string): Promise<void>;
  deleteEngineKey(engine: Engine): Promise<void>;

  // device key
  devicePublicKey(): Promise<string>;
  deviceSign(message: string): Promise<string>;
  /** Device secret (base64 seed) for `signJob` in the webview; null until a key exists. Memory only. */
  deviceSecretKey(): Promise<string | null>;
  /** Replace the device key (returns the public key). */
  deviceImportKey(secretKey: string): Promise<string>;

  // recovery key
  recoveryGenerate(): Promise<RecoveryKeyView>;
  recoveryVerify(indices: number[], words: string[]): Promise<boolean>;
  recoveryCommit(): Promise<void>;
  recoveryDiscard(): Promise<void>;
  recoveryRestore(typed: string): Promise<void>;

  // engines
  detectEngines(): Promise<EngineInfo[]>;

  // runtime sidecar
  runtimeStart(config: Record<string, unknown>): Promise<void>;
  runtimeStop(): Promise<void>;
  runtimeRestart(config?: Record<string, unknown>): Promise<void>;
  runtimeStatus(): Promise<RuntimeSnapshot>;
  onRuntimeEvent(cb: (e: RuntimeEvent) => void): Promise<NativeUnsubscribe>;

  // ai-memory
  memoryStart(): Promise<MemorySnapshot>;
  memoryStop(): Promise<MemorySnapshot>;
  memoryStatus(): Promise<MemorySnapshot>;
  onMemoryEvent(cb: (s: MemorySnapshot) => void): Promise<NativeUnsubscribe>;

  // OS integration
  notify(title: string, body: string): Promise<void>;
  /** FILE-2: save an incoming file to ~/Downloads/Tarry; resolves with the saved path. */
  saveDownload(fileName: string, bytes: Uint8Array): Promise<string>;
  /** Prints an HTML page to an A4 PDF in ~/Downloads/Tarry; resolves with the saved path. */
  savePdf(fileName: string, html: string): Promise<string>;
  /** Show a file saved by `saveDownload` or `savePdf` selected in Finder / Explorer. */
  revealDownload(path: string): Promise<void>;
  /**
   * Keeps a chat attachment on this PC (`~/.tarry/attachments/<transferId>/<name>`), resolves with its path.
   * The agent reads the file there, and the chat shows it from there once the relay has deleted its copy.
   */
  saveAttachment(transferId: string, fileName: string, bytes: Uint8Array): Promise<string>;
  /** The copy `saveAttachment` kept, or null when this PC has none. */
  readAttachment(transferId: string): Promise<{ name: string; bytes: Uint8Array } | null>;
  /** The file name of that copy without reading its bytes, or null. */
  attachmentName(transferId: string): Promise<string | null>;
  /** Marks a copy as one to keep: the Core's cleanup of old attachments leaves its folder alone. */
  keepAttachment(transferId: string): Promise<void>;
  /** Open an https link in the system browser. */
  openExternal(url: string): Promise<void>;
  autostartEnabled(): Promise<boolean>;
  setAutostart(enabled: boolean): Promise<void>;
  /** Scale of everything in the window: 1 is the normal size. */
  setZoom(factor: number): Promise<void>;
  /** `tarry://...` callbacks (email confirmation / OAuth). */
  onDeepLink(cb: (url: string) => void): Promise<NativeUnsubscribe>;
  /**
   * Like `onDeepLink` but only for links that arrive AFTER subscribing: the link the app was launched with
   * is not replayed. Use it for flows that must not mistake an old link for their own (OAuth return).
   */
  onNewDeepLink(cb: (url: string) => void): Promise<NativeUnsubscribe>;
  /** Dock icon (macOS) / window icon (Windows) follows the agent profile. No-op elsewhere. */
  setAppIcon(spec: AppIconSpec): Promise<void>;
  /** Restore the default app icon. */
  resetAppIcon(): Promise<void>;
  /** Tray menu language ('ko' | 'en'); remembered by Rust so the tray is right at the next start. */
  setTrayLanguage(lang: 'ko' | 'en'): Promise<void>;
  /** Shows or hides the tray's Core status line (only while AI is on). */
  setTrayCoreVisible(visible: boolean): Promise<void>;

  // the dog on the desktop (no-ops in a browser)
  /** Makes the dog's window, once. Rejects when it cannot. */
  petOpen(): Promise<void>;
  petClose(): Promise<void>;
  /** The part of the screen the dog walks on; null where there is none. */
  petArea(): Promise<PetArea | null>;
  /** Tells the dog's window how the dog looks. */
  petLook(look: PetLook): Promise<void>;
  /** What the dog's window reports. Check the value: it comes from another page. */
  onPetDid(listener: (did: PetDid) => void): Promise<NativeUnsubscribe>;
  /** Brings Tarry's window to the front, also from the tray. */
  showMain(): Promise<void>;

  // app updates
  /** This app's version (tauri.conf.json). */
  appVersion(): Promise<string>;
  /** Asks the release server for a newer version: null when there is none. Rejects when it cannot be asked. */
  checkUpdate(): Promise<AppUpdateInfo | null>;
  /**
   * Downloads and installs what the last `checkUpdate` found, then starts the app again (the promise then never
   * resolves). `onProgress` gets the downloaded share, 0..1, or null while the size is not known.
   */
  installUpdate(onProgress: (fraction: number | null) => void): Promise<void>;
}

export interface AppUpdateInfo {
  version: string;
  /** What changed, as written in the release manifest. */
  notes: string | null;
}

/** Map ai-memory snapshot to the shared MemoryStatus enum. */
export function toMemoryStatus(s: MemorySnapshot['status']): MemoryStatus {
  return s;
}

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

// ---- Tauri implementation ---------------------------------------------------------------

export async function createTauriNative(): Promise<NativeApi> {
  const { invoke } = await import('@tauri-apps/api/core');
  const { listen, emitTo } = await import('@tauri-apps/api/event');

  const slot = (e: Engine) => `engine-key:${e}`;
  // the update the last check found: installing needs the same object
  let foundUpdate: import('@tauri-apps/plugin-updater').Update | null = null;

  return {
    kind: 'tauri',
    platform: async () => (await invoke<{ platform: 'macos' | 'windows' }>('platform_info')).platform,

    engineKeyExists: (e) => invoke('secret_exists', { slot: slot(e) }),
    setEngineKey: (e, value) => invoke('secret_set', { slot: slot(e), value }),
    deleteEngineKey: (e) => invoke('secret_delete', { slot: slot(e) }),

    devicePublicKey: () => invoke('device_public_key'),
    deviceSign: (message) => invoke('device_sign', { message }),
    deviceSecretKey: () => invoke('device_secret_key'),
    deviceImportKey: (secretKey) => invoke('device_import_key', { secretKey }),

    recoveryGenerate: () => invoke('recovery_generate'),
    recoveryVerify: (indices, words) => invoke('recovery_verify', { indices, words }),
    recoveryCommit: () => invoke('recovery_commit'),
    recoveryDiscard: () => invoke('recovery_discard'),
    recoveryRestore: async (typed) => {
      try {
        await invoke('recovery_restore', { typed });
      } catch (e) {
        // Rust reports these in Korean; show them in the UI language
        const raw = e instanceof Error ? e.message : String(e);
        throw new Error(raw.includes('길이') ? tr('native.recoveryLength') : raw.includes('형식') ? tr('native.recoveryFormat') : raw);
      }
    },

    // Rust still reports Ollama; Tarry does not offer it
    detectEngines: async () => (await invoke<EngineInfo[]>('engines_detect')).filter((e) => isOfferedEngine(e.id)),

    runtimeStart: (config) => invoke('runtime_start', { config }),
    runtimeStop: () => invoke('runtime_stop'),
    runtimeRestart: (config) => invoke('runtime_restart', { config: config ?? null }),
    runtimeStatus: () => invoke('runtime_status'),
    onRuntimeEvent: (cb) => listen<RuntimeEvent>('tarry://runtime', (e) => cb(e.payload)),

    memoryStart: () => invoke('memory_start'),
    memoryStop: () => invoke('memory_stop'),
    memoryStatus: () => invoke('memory_status'),
    onMemoryEvent: (cb) => listen<MemorySnapshot>('tarry://memory', (e) => cb(e.payload)),

    notify: async (title, body) => {
      const n = await import('@tauri-apps/plugin-notification');
      let granted = await n.isPermissionGranted();
      if (!granted) granted = (await n.requestPermission()) === 'granted';
      if (granted) n.sendNotification({ title, body });
    },
    saveDownload: (fileName, bytes) =>
      invoke<string>('save_download', bytes, { headers: { 'x-file-name': encodeURIComponent(fileName) } }),
    savePdf: (fileName, html) =>
      invoke<string>('save_note_pdf', new TextEncoder().encode(html), { headers: { 'x-file-name': encodeURIComponent(fileName) } }),
    revealDownload: (path) => invoke('reveal_download', { path }),
    saveAttachment: (transferId, fileName, bytes) =>
      invoke<string>('attachment_save', bytes, { headers: { 'x-transfer-id': transferId, 'x-file-name': encodeURIComponent(fileName) } }),
    attachmentName: (transferId) => invoke<string | null>('attachment_name', { transferId }),
    keepAttachment: async (transferId) => {
      await invoke('attachment_keep', { transferId });
    },
    readAttachment: async (transferId) => {
      const name = await invoke<string | null>('attachment_name', { transferId });
      if (name === null) return null;
      return { name, bytes: new Uint8Array(await invoke<ArrayBuffer>('attachment_read', { transferId })) };
    },
    openExternal: (url) => invoke('open_external', { url }),
    autostartEnabled: async () => (await import('@tauri-apps/plugin-autostart')).isEnabled(),
    setAutostart: async (enabled) => {
      const a = await import('@tauri-apps/plugin-autostart');
      if (enabled) await a.enable();
      else await a.disable();
    },
    setZoom: async (factor) => (await import('@tauri-apps/api/webview')).getCurrentWebview().setZoom(factor),
    onDeepLink: async (cb) => {
      const d = await import('@tauri-apps/plugin-deep-link');
      const initial = await d.getCurrent();
      initial?.forEach(cb);
      return d.onOpenUrl((urls) => urls.forEach(cb));
    },
    onNewDeepLink: async (cb) => {
      const d = await import('@tauri-apps/plugin-deep-link');
      return d.onOpenUrl((urls) => urls.forEach(cb));
    },
    setAppIcon: (spec) =>
      'presetId' in spec
        ? invoke('set_app_icon_preset', { presetId: spec.presetId })
        : invoke('set_app_icon_image', spec.imageBytes),
    resetAppIcon: () => invoke('reset_app_icon'),
    setTrayLanguage: (lang) => invoke('set_tray_language', { lang }),
    setTrayCoreVisible: (visible) => invoke('set_tray_core_visible', { visible }),
    petOpen: async () => {
      await invoke('pet_open');
    },
    petClose: () => invoke('pet_close'),
    petArea: () => invoke<PetArea>('pet_area'),
    petLook: (look) => emitTo('pet', PET_LOOK_EVENT, look),
    onPetDid: (listener) => listen<PetDid>(PET_DID_EVENT, (e) => listener(e.payload)),
    showMain: async () => {
      const main = (await import('@tauri-apps/api/window')).getCurrentWindow();
      await main.show();
      // needs `core:window:allow-unminimize` (capabilities/default.json); without it a minimised Tarry stays down
      await main.unminimize().catch(() => undefined);
      await main.setFocus();
    },
    appVersion: async () => (await import('@tauri-apps/api/app')).getVersion(),
    checkUpdate: async () => {
      const { check } = await import('@tauri-apps/plugin-updater');
      foundUpdate = await check();
      return foundUpdate ? { version: foundUpdate.version, notes: foundUpdate.body?.trim() || null } : null;
    },
    installUpdate: async (onProgress) => {
      if (!foundUpdate) throw new Error('no update to install');
      let total: number | null = null;
      let done = 0;
      await foundUpdate.downloadAndInstall((e) => {
        if (e.event === 'Started') {
          total = e.data.contentLength ?? null;
          onProgress(total ? 0 : null);
        } else if (e.event === 'Progress') {
          done += e.data.chunkLength;
          onProgress(total ? Math.min(1, done / total) : null);
        } else onProgress(1);
      });
      await invoke('restart_app');
    },
  };
}

// ---- Browser stand-in -------------------------------------------------------------------

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32 without padding. */
export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Same grouping as the Rust side: 32 bytes -> 52 chars -> 13 groups of 4. */
export function recoveryGroups(bytes: Uint8Array): string[] {
  return base32Encode(bytes).match(/.{1,4}/g) ?? [];
}

function pickTwoDistinct(max: number): [number, number] {
  const buf = new Uint32Array(8);
  crypto.getRandomValues(buf);
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const picked: number[] = [];
  for (const n of buf) {
    if (n >= limit) continue;
    const idx = n % max;
    if (!picked.includes(idx)) picked.push(idx);
    if (picked.length === 2) break;
  }
  while (picked.length < 2) {
    const idx = Math.floor(Math.random() * max);
    if (!picked.includes(idx)) picked.push(idx);
  }
  picked.sort((a, b) => a - b);
  return [picked[0] ?? 0, picked[1] ?? 1];
}

export interface BrowserNativeOptions {
  /** Simulated installed engines. */
  engines?: EngineInfo[];
  autostart?: boolean;
  /** Observers for the OS side effects (tests, e2e). */
  onNotify?: (title: string, body: string) => void;
  onDownload?: (fileName: string, bytes: Uint8Array) => void;
  onPdf?: (fileName: string, html: string) => void;
  onReveal?: (path: string) => void;
  onOpenExternal?: (url: string) => void;
  onAppIcon?: (icon: AppIconSpec | null) => void;
  onZoom?: (factor: number) => void;
  /** App version the stand-in reports. */
  version?: string;
  /** A newer version the stand-in "finds" (design work, tests). */
  update?: AppUpdateInfo | null;
  /** Called in place of the restart that ends a real install. */
  onRestart?: () => void;
}

let browserKeyPair: { secretKey: string; publicKey: string } | null = null;
/** The browser stand-in keeps a real Ed25519 pair in memory so signed jobs verify. */
function browserKey(): { secretKey: string; publicKey: string } {
  browserKeyPair ??= generateKeyPair();
  return browserKeyPair;
}

export function createBrowserNative(opts: BrowserNativeOptions = {}): NativeApi {
  const keys = new Set<Engine>();
  let pending: Uint8Array | null = null;
  let pendingGroups: string[] = [];
  let autostart = opts.autostart ?? false;
  const attachments = new Map<string, { name: string; bytes: Uint8Array }>();
  let runtime: RuntimeSnapshot = { state: 'stopped', running: false, lastStatus: null };
  let memory: MemorySnapshot = { status: 'off', port: null, mcpUrl: null, binary: null, message: null };
  const runtimeListeners = new Set<(e: RuntimeEvent) => void>();
  const memoryListeners = new Set<(s: MemorySnapshot) => void>();
  const emitRuntime = (e: RuntimeEvent) => runtimeListeners.forEach((l) => l(e));
  const setMemory = (m: MemorySnapshot) => {
    memory = m;
    memoryListeners.forEach((l) => l(m));
  };

  const engines: EngineInfo[] = opts.engines ?? [
    { id: 'claude-code', installed: true, path: '/usr/local/bin/claude', version: '2.1.0 (Claude Code)', reachable: null },
    { id: 'codex', installed: true, path: '/opt/homebrew/bin/codex', version: 'codex-cli 0.9.0', reachable: null },
  ];

  return {
    kind: 'browser',
    platform: async () => 'macos',
    engineKeyExists: async (e) => keys.has(e),
    setEngineKey: async (e, v) => {
      if (!v.trim()) throw new Error(tr('native.emptyKey'));
      keys.add(e);
    },
    deleteEngineKey: async (e) => void keys.delete(e),
    devicePublicKey: async () => browserKey().publicKey,
    deviceSign: async () => 'BROWSER-PREVIEW-SIGNATURE',
    deviceSecretKey: async () => browserKey().secretKey,
    deviceImportKey: async (secretKey) => {
      browserKeyPair = { secretKey, publicKey: publicKeyFromSecret(secretKey) };
      return browserKeyPair.publicKey;
    },

    recoveryGenerate: async () => {
      pending = crypto.getRandomValues(new Uint8Array(32));
      pendingGroups = recoveryGroups(pending);
      return { groups: pendingGroups, challenge: pickTwoDistinct(pendingGroups.length) };
    },
    recoveryVerify: async (indices, words) => {
      if (!pending) throw new Error(tr('native.noPendingRecovery'));
      if (indices.length !== words.length || indices.length === 0) throw new Error('indices and words must match');
      return indices.every((i, n) => pendingGroups[i]?.toLowerCase() === (words[n] ?? '').trim().toLowerCase());
    },
    recoveryCommit: async () => {
      if (!pending) throw new Error(tr('native.noPendingRecovery'));
      pending = null;
      pendingGroups = [];
    },
    recoveryDiscard: async () => {
      pending = null;
      pendingGroups = [];
    },
    recoveryRestore: async (typed) => {
      const cleaned = typed.replace(/[\s-]/g, '');
      if (cleaned.length !== 52) throw new Error(tr('native.recoveryLength'));
    },

    detectEngines: async () => engines,

    runtimeStart: async () => {
      runtime = { state: 'starting', running: true, lastStatus: null };
      emitRuntime({ kind: 'status', status: { type: 'status', state: 'starting' } });
      const status = { type: 'status', state: 'ready', placeholder: true, queueLength: 0 };
      runtime = { state: 'ready', running: true, lastStatus: status };
      emitRuntime({ kind: 'status', status });
    },
    runtimeStop: async () => {
      runtime = { state: 'stopped', running: false, lastStatus: null };
      emitRuntime({ kind: 'exit', code: 0, expected: true });
    },
    runtimeRestart: async () => {
      runtime = { state: 'ready', running: true, lastStatus: { type: 'status', state: 'ready' } };
      emitRuntime({ kind: 'status', status: { type: 'status', state: 'ready' } });
    },
    runtimeStatus: async () => runtime,
    onRuntimeEvent: async (cb) => {
      runtimeListeners.add(cb);
      return () => void runtimeListeners.delete(cb);
    },

    memoryStart: async () => {
      setMemory({ status: 'unavailable', port: null, mcpUrl: null, binary: null, message: tr('native.memoryPreview') });
      return memory;
    },
    memoryStop: async () => {
      setMemory({ ...memory, status: 'off', message: null });
      return memory;
    },
    memoryStatus: async () => memory,
    onMemoryEvent: async (cb) => {
      memoryListeners.add(cb);
      return () => void memoryListeners.delete(cb);
    },

    notify: async (title, body) => {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(title, { body });
      opts.onNotify?.(title, body);
    },
    saveDownload: async (fileName, bytes) => {
      opts.onDownload?.(fileName, bytes);
      return `~/Downloads/Tarry/${fileName}`;
    },
    savePdf: async (fileName, html) => {
      // a browser cannot print to a file by itself: the page is what there is to look at
      opts.onPdf?.(fileName, html);
      return `~/Downloads/Tarry/${fileName}`;
    },
    revealDownload: async (path) => {
      opts.onReveal?.(path);
    },
    saveAttachment: async (transferId, fileName, bytes) => {
      attachments.set(transferId, { name: fileName, bytes });
      return `~/.tarry/attachments/${transferId}/${fileName}`;
    },
    readAttachment: async (transferId) => attachments.get(transferId) ?? null,
    attachmentName: async (transferId) => attachments.get(transferId)?.name ?? null,
    keepAttachment: async () => undefined,
    openExternal: async (url) => {
      opts.onOpenExternal?.(url);
    },
    autostartEnabled: async () => autostart,
    setAutostart: async (v) => {
      autostart = v;
    },
    setZoom: async (factor) => {
      opts.onZoom?.(factor);
    },
    onDeepLink: async () => () => {},
    onNewDeepLink: async () => () => {},
    setAppIcon: async (spec) => {
      opts.onAppIcon?.(spec);
    },
    resetAppIcon: async () => {
      opts.onAppIcon?.(null);
    },
    setTrayLanguage: async () => {},
    setTrayCoreVisible: async () => {},
    petOpen: async () => {},
    petClose: async () => {},
    petArea: async () => null,
    petLook: async () => {},
    onPetDid: async () => () => {},
    showMain: async () => {},
    appVersion: async () => opts.version ?? '0.1.0',
    checkUpdate: async () => opts.update ?? null,
    installUpdate: async (onProgress) => {
      for (const f of [0, 0.5, 1]) onProgress(f);
      opts.onRestart?.();
    },
  };
}

/**
 * Test seam for browser-driven e2e runs (Playwright): `window.__TARRY_NATIVE__` replaces individual
 * native calls (e.g. spawn the real runtime binary from the test process). Never present in the app.
 */
declare global {
  interface Window {
    __TARRY_NATIVE__?: Partial<NativeApi> & { browserOptions?: BrowserNativeOptions };
  }
}

export async function createNative(): Promise<NativeApi> {
  if (isTauri()) return createTauriNative();
  const hook = typeof window === 'undefined' ? undefined : window.__TARRY_NATIVE__;
  const { browserOptions, ...overrides } = hook ?? {};
  // design preview: `?update=0.2.0` makes the stand-in find that version
  const preview = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('update');
  return { ...createBrowserNative({ ...(preview ? { update: { version: preview, notes: null } } : {}), ...browserOptions }), ...overrides };
}

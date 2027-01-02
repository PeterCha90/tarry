import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Catalog } from './catalog/registry.js';
import { GmailService } from './gmail/service.js';
import { catalogControl, isCatalogCommand } from './catalog/control.js';
import { startCatalogPublisher } from './catalog/publish.js';
import { DEFAULT_LANGUAGE, publicKeyFromSecret, type Engine, type Language } from '@tarry/shared';
import { EventHub, StateEmitter } from './agui/hub.js';
import { protectedTransferIds, pruneAttachments } from './attachments.js';
import { ConfigError, mergeConfig, parseConfig, resolveAttachmentsDir, resolveStateDir, type RuntimeConfig } from './config.js';
import { DeviceGuard, RevokedMarker, type DeviceRow } from './device/guard.js';
import { EngineManager } from './engines/manager.js';
import { claudeModelFetcher, codexModelFetcher, type ModelFetcher } from './engines/modelCatalog.js';
import { ModelPublisher } from './engines/modelPublisher.js';
import { ControlCommandSchema, LocalHttpServer, type ControlCommand } from './http/server.js';
import { rt } from './i18n.js';
import { JobProcessor } from './jobs/processor.js';
import { JobQueue } from './jobs/queue.js';
import { errMessage, type Logger } from './log.js';
import { McpGateway } from './mcp/server.js';
import { MemoryBackfill } from './memory/backfill.js';
import { retierConversations } from './memory/retier.js';
import { MemoryService } from './memory/service.js';
import { listSources } from './wiki/sources.js';
import { WikiService } from './wiki/service.js';
import { WikiStore } from './wiki/store.js';
import { WikiSync } from './wiki/sync.js';
import { BookmarkEnricher } from './bookmarks/enricher.js';
import { fetchOgMetadata, type OgMetadata } from './net/og.js';
import { SessionStore } from './sessions.js';
import { SharedStateManager } from './state.js';
import { EXIT, type StatusEmitter } from './status.js';
import { enableMemoryByDefault, isFreshMemoryRow } from './memory/default.js';
import { createBlobStore } from './agui/blobs.js';
import { AuthError, connectSupabase, RealtimeBroadcaster, replaceSession, type Sb } from './supabase.js';
import { SecretVault } from './secrets/vault.js';
import { ConfirmBroker } from './tools/render.js';
import { UsageLog } from './usage.js';

export const RUNTIME_VERSION = '0.1.0';

export interface RuntimeOptions {
  config: unknown;
  status: StatusEmitter;
  log: Logger;
  /** Called with a process exit code when the runtime has stopped itself (revocation, fatal error, shutdown command). */
  onExit: (code: number) => void;
  /** Re-read the config source for `reload_config` without a body (the `--config` file). */
  reloadSource?: () => Promise<unknown>;
  /** Test seams. */
  fetchOg?: (url: string) => Promise<OgMetadata & { ok: boolean }>;
  engines?: EngineManager;
  catalog?: Catalog;
  /** Test seam: model list fetchers, so tests never call a real engine. */
  modelFetchers?: Partial<Record<Engine, ModelFetcher>>;
}

/** Wires everything together. One instance per process. */
export class Runtime {
  private config!: RuntimeConfig;
  private sb!: Sb;
  private userId = '';
  private deviceId = '';
  private hub!: EventHub;
  private stateEmitter!: StateEmitter;
  private state!: SharedStateManager;
  private engines!: EngineManager;
  private usage!: UsageLog;
  private models: ModelPublisher | null = null;
  private memory!: MemoryService;
  private wikiSync: WikiSync | null = null;
  private mcp!: McpGateway;
  private http!: LocalHttpServer;
  private broadcaster: RealtimeBroadcaster | null = null;
  private queue: JobQueue | null = null;
  private bookmarkEnricher: BookmarkEnricher | null = null;
  private guard: DeviceGuard | null = null;
  private processor!: JobProcessor;
  private catalog!: Catalog;
  private gmail: GmailService | null = null;
  private stopCatalogPublisher?: () => void;
  private stopped = false;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private readonly abort = new AbortController();
  private readonly controlToken: string;
  private readonly startedAt = Date.now();

  constructor(private readonly o: RuntimeOptions) {
    this.controlToken = randomBytes(24).toString('base64url');
    if (o.catalog) this.catalog = o.catalog;
  }

  get log(): Logger {
    return this.o.log;
  }

  private fatal(code: string, message: string, exit: number): void {
    this.o.status.emit({ type: 'error', code, message, fatal: true });
    this.o.log.error(`fatal ${code}`, message);
    void this.stop().finally(() => this.o.onExit(exit));
  }

  /** Boot. Resolves when `ready` was emitted; failures emit a fatal status line and call `onExit`. */
  async start(): Promise<boolean> {
    const { status, log } = this.o;
    status.emit({ type: 'booting' });
    try {
      this.config = parseConfig(this.o.config);
    } catch (e) {
      this.fatal('config', e instanceof ConfigError ? e.message : errMessage(e), EXIT.CONFIG);
      return false;
    }
    const c = this.config;
    this.deviceId = c.device.id;
    const stateDir = resolveStateDir(c);
    const marker = new RevokedMarker(stateDir);

    // PRD 4.2: a revoked device never serves again, even if someone restarts it with the same id.
    if (await marker.has(this.deviceId)) {
      status.emit({ type: 'revoked', reason: 'previously_revoked', deviceId: this.deviceId });
      this.o.onExit(EXIT.REVOKED);
      return false;
    }

    const getConfig = () => this.config;
    this.hub = new EventHub(null, log);
    this.stateEmitter = new StateEmitter(this.hub);
    this.state = new SharedStateManager(this.stateEmitter, status);

    try {
      const conn = await connectSupabase(
        c,
        (s) => status.emit({ type: 'session', accessToken: s.accessToken, refreshToken: s.refreshToken, expiresAt: s.expiresAt }),
        log,
      );
      this.sb = conn.sb;
      this.userId = conn.session.userId;
      status.emit({
        type: 'session',
        accessToken: conn.session.accessToken,
        refreshToken: conn.session.refreshToken,
        expiresAt: conn.session.expiresAt,
      });
    } catch (e) {
      this.fatal(e instanceof AuthError ? 'auth' : 'supabase', errMessage(e), EXIT.FATAL);
      return false;
    }

    // Migration 07: tell the server which auth session belongs to this device (signing it out ends that session).
    const bind = await (this.sb as unknown as { rpc(fn: string, a: unknown): Promise<{ error: { message: string } | null }> }).rpc(
      'bind_device_session',
      { p_device_id: this.deviceId },
    );
    if (bind.error) log.warn('bind_device_session failed', bind.error.message);

    this.guard = new DeviceGuard({
      sb: this.sb,
      userId: this.userId,
      deviceId: this.deviceId,
      marker,
      status,
      log,
      onRevoked: async (reason) => {
        await this.stop();
        // AI turned off is an ordinary stop, not a revocation
        this.o.onExit(reason === 'not_core' ? EXIT.OK : EXIT.REVOKED);
      },
      onRow: (row) => void this.onDeviceRow(row),
      // the host answers with a fresh session (reload_config); until then the device stays the Core
      onSessionLost: () => status.emit({ type: 'error', code: 'session_lost', message: 'the runtime lost its login', fatal: false }),
      intervalMs: c.heartbeatMs,
    });
    const first = await this.guard.check();
    if (first.ok === false) {
      await this.guard.revoke(first.reason);
      return false;
    }
    if (first.ok === 'unknown') {
      this.fatal('device_check', `cannot read this device's row: ${first.error}`, EXIT.FATAL);
      return false;
    }
    if (c.device.privateKey && first.row.public_key && publicKeyFromSecret(c.device.privateKey) !== first.row.public_key) {
      this.fatal('device_key_mismatch', 'device private key does not match devices.public_key', EXIT.CONFIG);
      return false;
    }

    this.engines = this.o.engines ?? new EngineManager(getConfig, log);
    this.usage = new UsageLog(join(stateDir, 'usage.jsonl'), log);
    this.engines.onUsage = (run) => void this.usage.record(run);
    this.memory = new MemoryService({
      getConfig,
      log,
      onStatus: (s) => {
        this.state.update({ memoryStatus: s });
        void this.reportMemoryStatus(s);
      },
    });
    this.mcp = new McpGateway(log, RUNTIME_VERSION);
    // the wiki of 보관소 and remembered conversations: markdown on this PC, read through jobs, the prompt and tools
    const wikiStore = new WikiStore(join(stateDir, 'wiki'), log);
    this.wikiSync = new WikiSync({
      store: wikiStore,
      engines: this.engines,
      sources: () =>
        listSources({ sb: this.sb, userId: this.userId, memory: this.memory, attachmentsDir: resolveAttachmentsDir(this.config), log }),
      memoryHas: (path) => this.memory.hasPage(path),
      language: () => this.language(),
      enabled: () => this.memory.deviceMemoryEnabled,
      isBusy: () => this.processor.busy,
      log,
      cwd: join(stateDir, 'assistant'),
    });
    const wiki = new WikiService({ store: wikiStore, sync: this.wikiSync, memory: this.memory, log });
    const confirm = new ConfirmBroker();
    const vault = new SecretVault();
    const sessions = SessionStore.at(stateDir);
    await sessions.load();

    this.catalog ??= new Catalog({ agentDir: c.agentDir ?? join(homedir(), '.tarry', 'agent'), homeDir: homedir(), stateDir, log });
    this.gmail = new GmailService({
      stateDir,
      userId: this.userId,
      settings: () => ({
        ...(this.config.vault?.key ? { vaultKey: this.config.vault.key } : {}),
        ...(this.config.google?.desktopClientId ? { clientId: this.config.google.desktopClientId } : {}),
        ...(this.config.google?.desktopClientSecret ? { clientSecret: this.config.google.desktopClientSecret } : {}),
      }),
      log,
      onStatus: (s) => this.http?.emitLocal('gmail_status', s),
      language: () => this.language(),
    });
    this.processor = new JobProcessor({
      sb: this.sb,
      userId: this.userId,
      deviceId: this.deviceId,
      getConfig,
      log,
      hub: this.hub,
      engines: this.engines,
      mcp: this.mcp,
      memory: this.memory,
      wiki,
      gmail: this.gmail,
      sessions,
      confirm,
      vault,
      catalog: this.catalog,
      fetchOg: this.o.fetchOg ?? ((url) => fetchOgMetadata(url)),
    });
    // attachment copies older than 30 days go; failure only costs disk space, so a failed lookup removes nothing
    void protectedTransferIds(this.sb, this.userId)
      .then((keep) => pruneAttachments(resolveAttachmentsDir(c), undefined, undefined, keep))
      .catch((e) => log.warn('attachment cleanup failed', errMessage(e)));
    this.stopCatalogPublisher = startCatalogPublisher({
      catalog: this.catalog,
      sb: this.sb,
      deviceId: this.deviceId,
      lang: () => this.language(),
      log,
    });

    try {
      await this.processor.recoverInterrupted();
      await this.engines.detect();
      this.syncEngineState();
      this.models = new ModelPublisher({
        file: join(stateDir, 'model-catalog.json'),
        fetchers: this.o.modelFetchers ?? { 'claude-code': claudeModelFetcher(getConfig), codex: codexModelFetcher(getConfig, log) },
        isAvailable: (e) => this.engines.available().includes(e),
        log,
        status,
      });
      this.engines.onModelUnavailable = (n) => this.models?.notice(n);
      await this.models.start();

      this.broadcaster = new RealtimeBroadcaster(this.sb, this.userId, log);
      await this.broadcaster.start();
      this.hub.setBroadcaster(this.broadcaster);
      this.hub.setBlobStore(createBlobStore(this.sb, this.userId));

      await this.mcp.listen(c.http.mcpPort);
      this.http = new LocalHttpServer({
        token: c.http.controlToken ?? this.controlToken,
        hub: this.hub,
        state: this.stateEmitter,
        log,
        allowedOrigins: c.http.allowedOrigins,
        health: () => ({
          version: RUNTIME_VERSION,
          uptimeMs: Date.now() - this.startedAt,
          engine: this.engines.current,
          memory: this.memory.current,
          queueLength: this.queue?.length ?? 0,
        }),
        control: (cmd) => this.control(cmd),
      });
      const port = await this.http.listen(c.http.port);

      // Memory may take a while to come up; do not hold the whole boot for it.
      // Registration default: a never-configured Core device gets memory on when ai-memory is available.
      const freshMemory = isFreshMemoryRow(first.row);
      const memoryStart = this.memory
        .configure(freshMemory ? true : first.row.memory_enabled)
        .then(async () => {
          if (!freshMemory) return;
          if (!(await enableMemoryByDefault(this.sb, this.deviceId, this.memory.current, log))) {
            await this.memory.configure(false); // not available: keep service state in line with the row
          }
        })
        .catch((e) => log.warn('memory start failed', errMessage(e)));
      await Promise.race([memoryStart, new Promise((r) => setTimeout(r, 3000))]);

      this.state.update({ coreOnline: true });
      this.state.snapshot();

      this.queue = new JobQueue({
        sb: this.sb,
        userId: this.userId,
        log,
        handle: (v, signal) => this.processor.handle(v, signal),
        language: () => this.processor.language(),
        isFastLane: this.processor.isFastLane,
        onQueueLength: (n) => this.state.update({ queueLength: n }),
      });
      await this.queue.start();

      await this.guard.tick(); // first heartbeat right away
      this.guard.start();
      this.heartbeatTimer = setInterval(() => this.state.snapshot(), 30_000);
      this.heartbeatTimer.unref();

      status.emit({
        type: 'ready',
        port,
        mcpPort: this.mcp.listeningPort,
        controlToken: c.http.controlToken ?? this.controlToken,
        pid: process.pid,
        version: RUNTIME_VERSION,
      });
      void this.processor.reclassify(this.abort.signal);
      // "+"-button bookmarks only store the URL: fill in title/description/thumbnail from OG data
      this.bookmarkEnricher = new BookmarkEnricher({ sb: this.sb, userId: this.userId, log, fetchOg: this.o.fetchOg ?? ((url) => fetchOgMetadata(url)) });
      void this.bookmarkEnricher.start().catch((e) => log.warn('bookmark enricher start failed', errMessage(e)));
      // one-time short titles/descriptions for older memory pages: trickles in while no job is running
      // first (both write pages again): older conversations move into the tier ai-memory forgets by its formula
      void retierConversations({ memory: this.memory, isBusy: () => this.processor.busy, log, stateDir }, this.abort.signal)
        .then((r) => log.debug('memory tier move', r))
        .catch((e) => log.warn('memory tier move failed', errMessage(e)))
        .then(() =>
          new MemoryBackfill({
            memory: this.memory,
            engines: this.engines,
            language: () => this.processor.language(),
            isBusy: () => this.processor.busy,
            log,
            stateDir,
          }).run(this.abort.signal),
        )
        .then((r) => log.debug('memory summaries backfill', r))
        .catch((e) => log.warn('memory summaries backfill failed', errMessage(e)));
      // the wiki reads 보관소 and what was remembered, a source at a time, while no job is running
      this.wikiSync?.start(this.abort.signal);
      return true;
    } catch (e) {
      this.fatal('boot', errMessage(e), EXIT.FATAL);
      return false;
    }
  }

  private syncEngineState(): void {
    this.state.update({ engine: this.engines.current, availableEngines: this.engines.available() });
  }

  private async onDeviceRow(row: DeviceRow): Promise<void> {
    // MEM-8: the user can switch memory off per device from any client.
    await this.memory?.configure(row.memory_enabled).catch((e) => this.log.warn('memory reconfigure failed', errMessage(e)));
  }

  private async reportMemoryStatus(s: string): Promise<void> {
    const { error } = await this.sb.from('devices').update({ memory_status: s }).eq('id', this.deviceId);
    if (error) this.log.debug('could not report memory_status', error.message);
  }

  /** Commands from POST /control. */
  async control(cmd: ControlCommand): Promise<Record<string, unknown>> {
    ControlCommandSchema.parse(cmd);
    if (isCatalogCommand(cmd)) {
      const lang = await this.language();
      if (!this.catalog) throw new Error(rt(lang, 'catalogNotReady'));
      return catalogControl(this.catalog, cmd, lang);
    }
    switch (cmd.action) {
      case 'switch_engine': {
        if (!this.engines.setCurrent(cmd.engine)) throw new Error(`${cmd.engine} 엔진을 사용할 수 없어요`);
        this.syncEngineState();
        return { engine: this.engines.current };
      }
      case 'redetect_engines': {
        await this.engines.detect();
        this.syncEngineState();
        void this.processor.reclassify(this.abort.signal);
        void this.models?.refresh();
        return { engines: this.engines.list() };
      }
      case 'reload_config': {
        const patch = cmd.config ?? (this.o.reloadSource ? await this.o.reloadSource() : undefined);
        if (patch === undefined) throw new Error('다시 읽을 설정이 없어요 (body.config 필요)');
        const next = parseConfig(cmd.config ? mergeConfig(this.o.config, patch) : patch);
        if (next.device.id !== this.deviceId) throw new Error('device id는 바꿀 수 없어요');
        const prev = this.config;
        this.config = next;
        if (cmd.config) (this.o as { config: unknown }).config = mergeConfig(this.o.config, patch);
        // also when the tokens look unchanged but the client dropped its login (a refresh that failed)
        const lost = !(await this.sb.auth.getSession().catch(() => null))?.data.session;
        if (next.session.refreshToken !== prev.session.refreshToken || lost) {
          await replaceSession(this.sb, next.session.accessToken, next.session.refreshToken);
          await (this.sb as unknown as { rpc(fn: string, a: unknown): Promise<unknown> }).rpc('bind_device_session', { p_device_id: this.deviceId });
        }
        if (JSON.stringify(next.memory) !== JSON.stringify(prev.memory)) await this.memory.start();
        await this.engines.detect();
        this.syncEngineState();
        void this.models?.refresh();
        return { reloaded: true, engines: this.engines.available(), memory: this.memory.current };
      }
      case 'models_get':
        return { ...(this.models?.get() ?? { engines: {}, unavailable: [] }) };
      case 'models_refresh':
        return { ...((await this.models?.refresh({ force: true })) ?? { engines: {}, unavailable: [] }) };
      case 'usage_get':
        return { usage: await this.usage.summary() };
      case 'gmail_status':
        return { ...(await this.gmailOrThrow().status()) };
      case 'gmail_connect':
        return this.gmailOrThrow().connect();
      case 'gmail_disconnect':
        return { ...(await this.gmailOrThrow().disconnect()) };
      case 'shutdown': {
        setTimeout(() => void this.stop().finally(() => this.o.onExit(EXIT.OK)), 10);
        return { stopping: true };
      }
    }
  }

  private gmailOrThrow(): GmailService {
    if (!this.gmail) throw new Error('not ready');
    return this.gmail;
  }

  private async language(): Promise<Language> {
    return (await this.processor?.language().catch(() => undefined)) ?? DEFAULT_LANGUAGE;
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.abort.abort();
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.models?.stop();
    this.guard?.stop();
    this.stopCatalogPublisher?.();
    this.gmail?.close();
    try {
      if (this.guard && !this.guard.isRevoked && this.state) this.state.update({ coreOnline: false });
      await Promise.race([this.hub?.flush(), new Promise((r) => setTimeout(r, 1000))]);
    } catch {
      /* best effort */
    }
    await this.queue?.stop().catch(() => undefined);
    this.processor?.stopSummaries();
    await this.bookmarkEnricher?.stop().catch(() => undefined);
    await this.wikiSync?.stop().catch(() => undefined);
    await this.http?.close().catch(() => undefined);
    await this.mcp?.close().catch(() => undefined);
    await this.memory?.stop().catch(() => undefined);
    await this.broadcaster?.stop().catch(() => undefined);
    this.o.status.emit({ type: 'stopped' });
  }
}


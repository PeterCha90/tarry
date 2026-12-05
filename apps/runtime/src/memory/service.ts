import { access } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { MemoryStatus } from '@tarry/shared';
import type { RuntimeConfig } from '../config.js';
import { errMessage, type Logger } from '../log.js';
import { AiMemoryMcpClient, type MemoryTransport } from './client.js';
import { AiMemoryProcess, freePort } from './process.js';

export interface MemoryHit {
  path?: string;
  text: string;
  /** ai-memory origin trust class (operator_authored / tool_result / model_generated) when reported. */
  trust?: string;
}

export interface MemoryScope {
  workspace: string;
  project: string;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** "~/dev/My App" -> "my-app" (safe project slug for tarry/<folder>). */
export function projectSlug(folderName: string): string {
  const s = folderName
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'workspace';
}

const LIST_KEYS = ['results', 'hits', 'pages', 'items', 'matches', 'memories', 'entries'];

/**
 * ai-memory result shapes are not fully documented, so parsing is tolerant: a JSON list (bare or under a
 * well-known key) becomes hits; anything else becomes one `unknown`-trust hit with the raw text.
 */
export function parseMemoryResult(text: string): { data: unknown; hits: MemoryHit[] } {
  const trimmed = text.trim();
  if (!trimmed) return { data: null, hits: [] };
  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return { data: trimmed, hits: [{ text: clip(trimmed, 4000), trust: 'unknown' }] };
  }
  let list: unknown[] | null = null;
  if (Array.isArray(data)) list = data;
  else if (data && typeof data === 'object') {
    for (const k of LIST_KEYS) {
      const v = (data as Record<string, unknown>)[k];
      if (Array.isArray(v)) {
        list = v;
        break;
      }
    }
  }
  if (!list) return { data, hits: [{ text: clip(trimmed, 4000), trust: 'unknown' }] };
  const hits = list.map((raw): MemoryHit => {
    if (typeof raw === 'string') return { text: clip(raw, 800), trust: 'unknown' };
    const o = (raw ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : undefined);
    const text = str('abstract') ?? str('snippet') ?? str('excerpt') ?? str('content') ?? str('body') ?? str('text') ?? str('title') ?? JSON.stringify(o);
    return {
      path: str('path') ?? str('page_path') ?? str('id'),
      text: clip(text, 800),
      trust: str('trust_class') ?? str('trust') ?? str('provenance') ?? str('origin') ?? 'unknown',
    };
  });
  return { data, hits };
}

export type MemoryStatusListener = (status: MemoryStatus) => void;

export interface MemoryServiceDeps {
  getConfig: () => RuntimeConfig;
  log: Logger;
  onStatus: MemoryStatusListener;
  /** Test seam: use a fake transport instead of spawning ai-memory. */
  transportFactory?: (baseUrl: string, token: string | undefined) => MemoryTransport;
  /** Test seam: skip spawning (assume a server is already up). */
  spawn?: boolean;
}

/**
 * ai-memory integration: lifecycle, scoped queries/writes, list/search/delete for memory jobs and handoff.
 * Everything it returns is *untrusted* text and is labelled with provenance before reaching an engine.
 */
export class MemoryService {
  private status: MemoryStatus = 'unavailable';
  private transport: MemoryTransport | null = null;
  private proc: AiMemoryProcess | null = null;
  private tools = new Map<string, Set<string>>();
  /** Runtime opt-out on top of config (devices.memory_enabled / "기억 기능 끄기"). */
  private deviceEnabled = true;

  constructor(private readonly d: MemoryServiceDeps) {}

  get current(): MemoryStatus {
    return this.status;
  }
  get ready(): boolean {
    return this.status === 'ready' && this.transport !== null;
  }
  get workspaceName(): string {
    return this.d.getConfig().memory.workspace;
  }

  private setStatus(s: MemoryStatus): void {
    if (s !== this.status) {
      this.status = s;
      this.d.onStatus(s);
    }
  }

  /** Effective on/off: config master switch AND the device's own `memory_enabled`. */
  get enabled(): boolean {
    return this.d.getConfig().memory.enabled && this.deviceEnabled;
  }

  private startedOnce = false;

  /** Apply the device's own `memory_enabled`; (re)starts when it changed or nothing has started yet. */
  async configure(deviceEnabled: boolean): Promise<void> {
    if (deviceEnabled === this.deviceEnabled && this.startedOnce) return;
    this.deviceEnabled = deviceEnabled;
    await this.start();
  }

  /** (Re)start according to the current config. Safe to call repeatedly. */
  async start(): Promise<void> {
    this.startedOnce = true;
    await this.stop();
    const m = this.d.getConfig().memory;
    if (!this.enabled) return this.setStatus('off');

    let baseUrl = m.baseUrl;
    if (!baseUrl) {
      if (!m.binaryPath || !(await executable(m.binaryPath))) return this.setStatus('unavailable');
      this.setStatus('starting');
      const port = m.port ?? (await freePort());
      this.proc = new AiMemoryProcess(
        {
          binaryPath: m.binaryPath,
          dataDir: m.dataDir ?? join(homedir(), '.tarry', 'ai-memory'),
          token: m.token,
          port,
          serveArgs: m.serveArgs,
        },
        this.d.log,
        (reason) => {
          this.d.log.error('ai-memory stopped', reason);
          this.setStatus('error');
        },
      );
      try {
        await this.proc.start();
      } catch (e) {
        this.d.log.error('ai-memory start failed', errMessage(e));
        return this.setStatus('error');
      }
      baseUrl = this.proc.baseUrl;
    } else {
      this.setStatus('starting');
    }

    const factory = this.d.transportFactory ?? ((u, t) => new AiMemoryMcpClient(u, t));
    this.transport = factory(baseUrl, m.token);
    if (await this.waitReady()) this.setStatus('ready');
    else {
      this.setStatus('error');
    }
  }

  private async waitReady(timeoutMs = 20_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        const tools = await this.transport!.listTools();
        this.tools = new Map(tools.map((t) => [t.name, new Set(Object.keys(t.inputSchema?.properties ?? {}))]));
        return true;
      } catch (e) {
        if (Date.now() > deadline) {
          this.d.log.warn('ai-memory not reachable', errMessage(e));
          return false;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }

  async stop(): Promise<void> {
    const t = this.transport;
    this.transport = null;
    if (t) await t.close().catch(() => undefined);
    if (this.proc) await this.proc.stop();
    this.proc = null;
  }

  scope(workspaceFolder: string | null): MemoryScope {
    return { workspace: this.workspaceName, project: workspaceFolder ? projectSlug(workspaceFolder) : 'assistant' };
  }

  /** Keep only the arguments the live tool schema knows (schemas are discovered on connect). */
  private shape(tool: string, args: Record<string, unknown>): Record<string, unknown> {
    const known = this.tools.get(tool);
    if (!known || known.size === 0) return args;
    return Object.fromEntries(Object.entries(args).filter(([k]) => known.has(k)));
  }

  private async call(tool: string, args: Record<string, unknown>) {
    if (!this.transport || !this.ready) throw new Error(`memory_${this.status}`);
    const r = await this.transport.callTool(tool, this.shape(tool, args));
    if (r.isError) throw new Error(`${tool}: ${clip(r.text, 300)}`);
    return parseMemoryResult(r.text);
  }

  /** MEM-3: relevant memories for a request, as untrusted hits. Never throws (memory is optional). */
  async query(text: string, scope: MemoryScope, limit = 5): Promise<MemoryHit[]> {
    if (!this.ready) return [];
    try {
      const r = await this.call('memory_query', { query: text, ...scope });
      return r.hits.slice(0, limit);
    } catch (e) {
      this.d.log.warn('memory_query failed', errMessage(e));
      return [];
    }
  }

  /** Ollama has no ai-memory hooks: Tarry writes the exchange itself (MEM-5). Never throws. */
  async writePage(scope: MemoryScope, page: { path: string; body: string; kind?: string; abstract?: string }): Promise<boolean> {
    if (!this.ready) return false;
    const bodyField = ['content', 'body', 'text', 'markdown'].find((k) => this.tools.get('memory_write_page')?.has(k)) ?? 'content';
    try {
      await this.call('memory_write_page', {
        ...scope,
        path: page.path,
        scope: 'project',
        kind: page.kind ?? 'conversation',
        abstract: page.abstract,
        [bodyField]: page.body,
      });
      return true;
    } catch (e) {
      this.d.log.warn('memory_write_page failed', errMessage(e));
      return false;
    }
  }

  async list(limit = 50, scope?: MemoryScope) {
    const r = await this.call('memory_recent', { limit, ...(scope ?? { workspace: this.workspaceName }) });
    return { items: r.hits, raw: r.data };
  }

  async search(query: string, limit = 20, scope?: MemoryScope) {
    const r = await this.call('memory_query', { query, ...(scope ?? { workspace: this.workspaceName }) });
    return { items: r.hits.slice(0, limit), raw: r.data };
  }

  /** `page_path` is `<project>/<path>`, `<workspace>/<project>/<path>` or a bare path in tarry/assistant. */
  async deletePage(pagePath: string): Promise<void> {
    const parts = pagePath.split('/').filter(Boolean);
    let workspace = this.workspaceName;
    let project = 'assistant';
    let path = pagePath;
    if (parts[0] === workspace && parts.length >= 3) {
      project = parts[1] as string;
      path = parts.slice(2).join('/');
    }
    await this.call('memory_delete_page', { workspace, project, path });
  }

  /** MEM-4: record a handoff (best effort) so the next engine's ai-memory hook can pick it up. */
  async beginHandoff(scope: MemoryScope, conversationId: string, summary: string): Promise<boolean> {
    if (!this.ready) return false;
    const ok = await this.writePage(scope, {
      path: `handoffs/${conversationId}.md`,
      body: summary,
      kind: 'handoff',
      abstract: '엔진 전환 인수인계',
    });
    try {
      await this.call('memory_handoff_begin', { ...scope });
    } catch (e) {
      this.d.log.debug('memory_handoff_begin failed', errMessage(e));
    }
    return ok;
  }
}

async function executable(p: string): Promise<boolean> {
  try {
    await access(p, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** True when the user asked not to remember this exchange (MEM-8): "기억하지 마", "이건 기억 안 해도 돼"... */
export function isNoMemoryRequest(text: string): boolean {
  return /(기억\s*(하지|하진|안)\s*(마|말|해도)|기억\s*하지\s*않아도|잊어\s*줘|메모리에\s*(저장|남기)지\s*마|don'?t\s+remember)/i.test(text);
}

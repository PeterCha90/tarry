import { access } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { MemoryStatus } from '@tarry/shared';
import type { RuntimeConfig } from '../config.js';
import { errMessage, type Logger } from '../log.js';
import { AiMemoryMcpClient, type MemoryTransport } from './client.js';
import { AiMemoryProcess, freePort } from './process.js';
import { composePage, leadDescription } from './summary.js';

export interface MemoryHit {
  path?: string;
  text: string;
  /** ai-memory origin trust class (operator_authored / tool_result / model_generated) when reported. */
  trust?: string;
  /** Page title, left out when ai-memory only echoed the file name (pages written without an `# H1`). */
  title?: string;
  /** The model-written one-sentence description (`> ...` right under the title), when the page has one. */
  description?: string;
  /** Last update (ISO). `memory_recent` reports it only as `rank` (epoch microseconds); see `list`. */
  updatedAt?: string;
  /** ai-memory project the page belongs to (`assistant` or a workspace folder slug). */
  project?: string;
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

/** ai-memory snippets come HTML-escaped (`&quot;`); the app shows plain text. */
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'" };
export function decodeEntities(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|apos|#39|#x27);/g, (_, k: string) => ENTITIES[k] ?? _);
}

/** Epoch seconds, milliseconds or microseconds (ai-memory uses µs) to ISO; null when it is not a plausible time. */
export function epochToIso(n: number): string | null {
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n > 1e14 ? n / 1000 : n > 1e11 ? n : n * 1000;
  // 2000-01-01 .. 2100-01-01: anything else is a relevance score, not a time
  if (ms < 946_684_800_000 || ms > 4_102_444_800_000) return null;
  return new Date(Math.round(ms)).toISOString();
}

/** End (epoch ms, UTC) of the day in a `conversations/YYYY-MM-DD/...` path, null for any other path. */
function conversationDayEnd(path?: string): number | null {
  const m = path ? /(?:^|\/)conversations\/(\d{4}-\d{2}-\d{2})\//.exec(path) : null;
  const t = m ? Date.parse(`${m[1]}T23:59:59.999Z`) : NaN;
  return Number.isFinite(t) ? t : null;
}

const stem = (p: string) => (p.split('/').pop() ?? p).replace(/\.md$/i, '');

/** First sentence of a page's text (markdown marks dropped), for pages saved without a title. Same rule as the client. */
export function leadSentence(text: string): string | undefined {
  const body = text.replace(/<\/?mark>/gi, '').replace(/(\*\*|__|`)/g, '').replace(/\s+/g, ' ').trim();
  if (!body) return undefined;
  const sentence = (/^(.+?[.!?。？！])(\s|$)/u.exec(body)?.[1] ?? body).trim();
  return sentence.length > 80 ? `${sentence.slice(0, 79).trimEnd()}…` : sentence;
}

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
    const o = data as Record<string, unknown>;
    // `memory_query(global: true)` reports cross-project matches under `global_hits` (and leaves `hits` empty)
    const global = Array.isArray(o.global_hits) ? o.global_hits : null;
    for (const k of LIST_KEYS) {
      const v = o[k];
      if (Array.isArray(v)) {
        list = global && k === 'hits' ? [...v, ...global] : v;
        break;
      }
    }
    if (!list && global) list = global;
  }
  if (!list) return { data, hits: [{ text: clip(trimmed, 4000), trust: 'unknown' }] };
  const hits = list.map((raw): MemoryHit => {
    if (typeof raw === 'string') return { text: clip(raw, 800), trust: 'unknown' };
    const o = (raw ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : undefined);
    const text = str('abstract') ?? str('snippet') ?? str('excerpt') ?? str('content') ?? str('body') ?? str('text') ?? str('title') ?? JSON.stringify(o);
    const path = str('path') ?? str('page_path') ?? str('id');
    const ws = str('workspace_name');
    const proj = str('project_name');
    const title = str('title');
    const description = leadDescription(decodeEntities(text));
    const updated = o.updated_at;
    const updatedAt = typeof updated === 'string' ? updated : typeof updated === 'number' ? (epochToIso(updated) ?? undefined) : undefined;
    return {
      // cross-project hits carry their origin so the page can be deleted later (see deletePage)
      path: path && ws && proj ? `${ws}/${proj}/${path}` : path,
      text: clip(decodeEntities(text), 800),
      trust: str('trust_class') ?? str('trust') ?? str('provenance') ?? str('origin') ?? 'unknown',
      // a page written without an `# H1` gets its file name as title (a run id): not worth showing
      ...(title && !(path && title === stem(path)) ? { title: decodeEntities(title) } : {}),
      ...(description ? { description } : {}),
      ...(updatedAt ? { updatedAt } : {}),
      ...(proj ? { project: proj } : {}),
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
/** The tier remembered conversations are written in: the one ai-memory's retention formula ages and forgets. */
export const CONVERSATION_TIER = 'episodic';
/** ai-memory's own cap on `memory_recent`. */
const RECENT_MAX = 100;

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

  /** The device's own `memory_enabled` switch alone (the wiki follows it; it does not need ai-memory to be running). */
  get deviceMemoryEnabled(): boolean {
    return this.deviceEnabled;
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

  /** Projects Tarry has used under its workspace (ai-memory 3.7.3 has no MCP tool to list them). */
  private readonly projects = new Set<string>(['assistant']);

  scope(workspaceFolder: string | null): MemoryScope {
    const project = workspaceFolder ? projectSlug(workspaceFolder) : 'assistant';
    this.projects.add(project);
    return { workspace: this.workspaceName, project };
  }

  /** Every project Tarry may have written to: the assistant, the allow-listed folders and any scope used so far. */
  private candidateProjects(): string[] {
    const all = new Set(this.projects);
    for (const w of this.d.getConfig().workspaces) all.add(projectSlug(basename(w)));
    return [...all];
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

  /** A workspace/project that has not been written to yet: ai-memory creates it on the first write, not before. */
  private static notFound(e: unknown): boolean {
    return /workspace '[^']*' not found|project '[^']*' not found/i.test(errMessage(e));
  }

  /** MEM-3: relevant memories for a request, as untrusted hits. Never throws (memory is optional). */
  async query(text: string, scope: MemoryScope, limit = 5): Promise<MemoryHit[]> {
    if (!this.ready) return [];
    try {
      const r = await this.call('memory_query', { query: text, ...scope });
      return r.hits.slice(0, limit);
    } catch (e) {
      // nothing written under this scope yet is not a failure
      if (MemoryService.notFound(e)) return [];
      this.d.log.warn('memory_query failed', errMessage(e));
      return [];
    }
  }

  /**
   * Tarry's engines run without ai-memory hooks, so Tarry records exchanges itself (MEM-5). Never throws.
   * ai-memory creates the workspace/project on the first write. `scope` is deliberately not sent: on
   * `memory_write_page` it only accepts "global"/"profile" (cross-project), not "project".
   */
  async writePage(
    scope: MemoryScope,
    page: { path: string; body: string; kind?: string; abstract?: string; title?: string; description?: string; expectedPageId?: string },
  ): Promise<boolean> {
    if (!this.ready) return false;
    const declared = this.tools.get('memory_write_page');
    const bodyField = ['body', 'content', 'text', 'markdown'].find((k) => declared?.has(k)) ?? 'body';
    // ai-memory takes the title from the body's first `# H1` (its docs advise against the `title` argument);
    // without one the title is the file name, which is a run id here
    const heading = page.title?.replace(/[\s#]+/g, ' ').trim();
    const description = page.description?.replace(/\s+/g, ' ').trim() || undefined;
    const kind = page.kind ?? 'conversation';
    try {
      await this.call('memory_write_page', {
        ...scope,
        path: page.path,
        kind,
        // ai-memory's forgetting formula only runs on episodic pages; its default tier (semantic) is kept forever
        ...(kind === 'conversation' ? { tier: CONVERSATION_TIER } : {}),
        abstract: description ?? page.abstract,
        ...(page.expectedPageId ? { expected_page_id: page.expectedPageId } : {}),
        // the description sits under the H1 as a quote: ai-memory returns the start of the body (not `abstract`)
        // in list and search results, so that is where it is read back from
        [bodyField]: composePage({ title: heading, description, rest: page.body }),
      });
      this.projects.add(scope.project);
      return true;
    } catch (e) {
      this.d.log.warn('memory_write_page failed', errMessage(e));
      return false;
    }
  }

  /**
   * Recent pages. Without a scope: every Tarry project (ai-memory needs workspace AND project together, so each
   * candidate pair is read separately; a pair that does not exist yet is skipped) merged newest first.
   * Paths come back as `<workspace>/<project>/<path>` so `deletePage` can find them again.
   */
  async list(limit = 50, scope?: MemoryScope) {
    const pairs = scope ? [scope] : this.candidateProjects().map((project) => ({ workspace: this.workspaceName, project }));
    const found: Array<{ hit: MemoryHit; rank: number }> = [];
    const raw: unknown[] = [];
    for (const p of pairs) {
      let r;
      try {
        r = await this.call('memory_recent', { limit, ...p });
      } catch (e) {
        if (MemoryService.notFound(e)) continue;
        throw e;
      }
      raw.push(r.data);
      const rows = (r.data as { hits?: Array<Record<string, unknown>> } | null)?.hits;
      r.hits.forEach((hit, i) => {
        let rank = Number(rows?.[i]?.rank);
        // memory_recent ranks by update time and reports it only as `rank` (epoch µs)
        let updatedAt = hit.updatedAt ?? epochToIso(rank) ?? undefined;
        // a page that was rewritten later (a summary added) keeps the day of its conversation
        const cap = conversationDayEnd(hit.path);
        if (cap !== null && updatedAt && Date.parse(updatedAt) > cap) {
          updatedAt = new Date(cap).toISOString();
          if (Number.isFinite(rank)) rank = Math.min(rank, cap * 1000);
        }
        found.push({
          hit: { ...hit, path: hit.path ? `${p.workspace}/${p.project}/${hit.path}` : hit.path, project: p.project, ...(updatedAt ? { updatedAt } : {}) },
          rank: Number.isFinite(rank) ? rank : 0,
        });
      });
    }
    found.sort((a, b) => b.rank - a.rank);
    return { items: found.slice(0, limit).map((f) => f.hit), raw };
  }

  /**
   * Full-text search. Without a scope: across every project (`global`), keeping only Tarry's workspace.
   * (`global` cannot be combined with workspace/project.)
   */
  async search(query: string, limit = 20, scope?: MemoryScope) {
    if (scope) {
      try {
        const r = await this.call('memory_query', { query, ...scope });
        return { items: r.hits.slice(0, limit), raw: r.data };
      } catch (e) {
        if (MemoryService.notFound(e)) return { items: [], raw: null };
        throw e;
      }
    }
    // other workspaces share the store: over-fetch, then keep Tarry's
    const r = await this.call('memory_query', { query, global: true, limit: Math.min(limit * 5, 100) });
    const mine = `${this.workspaceName}/`;
    const items = r.hits.filter((h) => h.path?.startsWith(mine)).slice(0, limit);
    // search hits carry a relevance score, not a time: borrow the update time (and a missing title) from the
    // recent list so the screen can date them. Best effort; pages older than that list stay undated.
    if (items.some((h) => !h.updatedAt)) {
      try {
        const recent = new Map((await this.list(100)).items.map((h) => [h.path, h]));
        for (const h of items) {
          const m = recent.get(h.path);
          if (!m) continue;
          h.updatedAt ??= m.updatedAt;
          // a search snippet starts mid-page; an untitled page is named by its opening sentence (as on the list)
          h.title ??= m.title ?? leadSentence(m.text);
          h.description ??= m.description;
        }
      } catch (e) {
        this.d.log.debug('memory search: no update times', errMessage(e));
      }
    }
    return { items, raw: r.data };
  }

  /** `page_path` is `<workspace>/<project>/<path>` (as list/search return it) or a bare path in tarry/assistant. */
  async deletePage(pagePath: string): Promise<void> {
    const parts = pagePath.split('/').filter(Boolean);
    const workspace = this.workspaceName;
    let project = 'assistant';
    let path = parts.join('/');
    if (parts[0] === workspace && parts.length >= 3) {
      project = parts[1] as string;
      path = parts.slice(2).join('/');
    }
    await this.call('memory_delete_page', { workspace, project, path });
  }

  /** `<workspace>/<project>/<path>` (as list/search return it) back into a scope and the page path inside it. */
  static splitPagePath(pagePath: string, workspace: string): { scope: MemoryScope; path: string } {
    const parts = pagePath.split('/').filter(Boolean);
    if (parts[0] === workspace && parts.length >= 3) return { scope: { workspace, project: parts[1]! }, path: parts.slice(2).join('/') };
    return { scope: { workspace, project: 'assistant' }, path: parts.join('/') };
  }

  /**
   * Paths (inside the scope) of the live pages whose path starts with `prefix`, newest first, at most `limit`
   * (ai-memory caps a list at 100). A list is not a use: unlike a read or a search it leaves the page's access
   * count alone, so it does not keep a memory alive. Throws when memory cannot answer.
   */
  async listPaths(scope: MemoryScope, prefix: string, limit = RECENT_MAX): Promise<string[]> {
    if (!this.tools.get('memory_recent')?.has('path_prefix')) throw new Error('memory_recent: no path_prefix');
    try {
      const r = await this.call('memory_recent', { ...scope, limit: Math.min(limit, RECENT_MAX), path_prefix: prefix });
      return r.hits.map((h) => h.path).filter((p): p is string => typeof p === 'string' && p.startsWith(prefix));
    } catch (e) {
      if (MemoryService.notFound(e)) return [];
      throw e;
    }
  }

  /**
   * Every remembered conversation, as `<workspace>/<project>/<path>`, a month at a time (and a day at a time for a
   * month that fills ai-memory's 100-page list), going `months` back from `now`. Throws when memory cannot answer.
   */
  async conversationPaths(now: Date, months = 36): Promise<string[]> {
    const out: string[] = [];
    const two = (n: number) => String(n).padStart(2, '0');
    for (const project of this.candidateProjects()) {
      const scope = { workspace: this.workspaceName, project };
      for (let i = 0; i < months; i++) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        const month = `conversations/${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}`;
        let paths = await this.listPaths(scope, `${month}-`);
        if (paths.length >= RECENT_MAX) {
          paths = [];
          for (let day = 1; day <= 31; day++) paths.push(...(await this.listPaths(scope, `${month}-${two(day)}/`)));
        }
        for (const p of paths) out.push(`${scope.workspace}/${scope.project}/${p}`);
      }
    }
    return out;
  }

  /**
   * Whether ai-memory still has this page. False only on a clear answer (the list came back without it): that is a
   * page ai-memory forgot or the user deleted. Null when it cannot be told (memory off, starting, an error).
   */
  async hasPage(pagePath: string): Promise<boolean | null> {
    if (!this.ready) return null;
    const { scope, path } = MemoryService.splitPagePath(pagePath, this.workspaceName);
    try {
      return (await this.listPaths(scope, path, 20)).includes(path);
    } catch (e) {
      this.d.log.debug('memory page check failed', errMessage(e));
      return null;
    }
  }

  /** The full page (body, kind, version id). Null when it cannot be read; never throws. */
  async readPage(pagePath: string): Promise<{ scope: MemoryScope; path: string; body: string; kind?: string; tier?: string; pageId?: string; truncated: boolean } | null> {
    if (!this.ready) return null;
    const { scope, path } = MemoryService.splitPagePath(pagePath, this.workspaceName);
    try {
      const r = await this.call('memory_read_page', { ...scope, path, max_chars: 64_000 });
      const o = (r.data ?? {}) as { body?: unknown; page_id?: unknown; truncated?: unknown; frontmatter?: { kind?: unknown; tier?: unknown } };
      if (typeof o.body !== 'string') return null;
      return {
        scope,
        path,
        body: o.body,
        ...(typeof o.frontmatter?.kind === 'string' ? { kind: o.frontmatter.kind } : {}),
        ...(typeof o.frontmatter?.tier === 'string' ? { tier: o.frontmatter.tier } : {}),
        ...(typeof o.page_id === 'string' ? { pageId: o.page_id } : {}),
        truncated: o.truncated === true,
      };
    } catch (e) {
      this.d.log.debug('memory_read_page failed', errMessage(e));
      return null;
    }
  }

  /** MEM-4: record a handoff (best effort) so the next engine's ai-memory hook can pick it up. */
  async beginHandoff(scope: MemoryScope, conversationId: string, summary: string): Promise<boolean> {
    if (!this.ready) return false;
    const ok = await this.writePage(scope, {
      path: `handoffs/${conversationId}.md`,
      body: summary,
      kind: 'handoff',
      title: '엔진 전환 인수인계',
      abstract: '엔진 전환 인수인계',
    });
    try {
      await this.call('memory_handoff_begin', { ...scope, summary: clip(summary, 4000) });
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

import { randomUUID } from 'node:crypto';
import { createRelayUploader, readFileKey } from '../storage/relay.js';
import { openSealedJson } from '@tarry/relay/client';
import { browserBinary, detectBrowser, type BrowserKind } from '../browser/detect.js';
import { createBrowserDriver, type BrowserDriver } from '../browser/driver.js';
import type { SecretVault } from '../secrets/vault.js';
import { join } from 'node:path';
import { displayAgentName, EngineSchema, isOfferedEngine, parseSlashCommand, type Engine, type Json, type JobPayloadMap, type Language } from '@tarry/shared';
import { LanguageResolver, rt } from '../i18n.js';
import type { RuntimeConfig } from '../config.js';
import { resolveAttachmentsDir, resolveStateDir } from '../config.js';
import { attachmentsBlock, resolveAttachments } from '../attachments.js';
import { EventHub, RunEmitter } from '../agui/hub.js';
import { composePrompt, buildSystemPrompt, handoffBlock, historyBlock, memoryBlock, openNoteBlock, replyBlock, turnContextBlock, wikiBlock } from '../engines/prompt.js';
import { openFolderCommands } from '../engines/openFolder.js';
import { EngineManager } from '../engines/manager.js';
import { EngineError, type HistoryMessage } from '../engines/types.js';
import { categorizePrompt, handleLinkDrop, sanitizeForPrompt, parseCategory, reclassifyUncategorized, type Categorizer } from '../intents/bookmark.js';
import { fallbackTitle, parseTitle, shouldRetitle, titlePrompt, type TitleMessage } from '../intents/title.js';
import { errMessage, type Logger } from '../log.js';
import { McpGateway } from '../mcp/server.js';
import { isNoMemoryRequest, MemoryService, type MemoryScope } from '../memory/service.js';
import { SummaryBatcher } from '../memory/summary.js';
import { extractUrls, isLinkDrop, type OgMetadata } from '../net/og.js';
import { SessionStore } from '../sessions.js';
import type { WikiService } from '../wiki/service.js';
import type { Sb } from '../supabase.js';
import { systemTimezone } from '../time.js';
import { TOOL_DEFS } from '../tools/handlers.js';
import type { GmailService } from '../gmail/service.js';
import { ConfirmBroker, RenderSession } from '../tools/render.js';
import { NO_CAPABILITIES, type RunCapabilities } from '../catalog/active.js';
import { checkMcpServer, mcpReport, type McpCheck, type McpReportRow } from '../catalog/check.js';
import { expandSkillCommand } from '../catalog/invoke.js';
import type { Catalog } from '../catalog/registry.js';
import type { ToolContext } from '../tools/types.js';
import { resolveFolders, resolveWorkspace, WorkspaceError, type ResolvedWorkspace } from '../workspace.js';
import { eraseSealedContext, JobFailure, type JobHandlerResult, type VerifiedJob } from './queue.js';
import type { JobRow } from './verify.js';

export interface ProcessorDeps {
  sb: Sb;
  userId: string;
  deviceId: string;
  getConfig: () => RuntimeConfig;
  log: Logger;
  hub: EventHub;
  engines: EngineManager;
  mcp: McpGateway;
  memory: MemoryService;
  /** The wiki (기억 screen jobs, per-turn context, tools). Missing: the wiki jobs fail as unavailable. */
  wiki?: WikiService;
  /** The Gmail connection (gmail_* tools). */
  gmail?: GmailService;
  sessions: SessionStore;
  confirm: ConfirmBroker;
  /** Identity values the user sent from the phone or PC; one per runtime. */
  vault: SecretVault;
  /** Which browser this PC can drive and the driver for it (default: look on PATH). Never throws into a run. */
  /** Override of when the 정부24 tools open (tests). */
  govOpensAt?: number;
  /** `egoUsable`: the ego-browser skill is on and writes are allowed. */
  probeBrowser?: (egoUsable: boolean) => Promise<{ browser: BrowserKind | null; driver?: BrowserDriver }>;
  catalog: Catalog;
  fetchOg: (url: string) => Promise<OgMetadata & { ok: boolean }>;
  now?: () => Date;
  confirmTimeoutMs?: number;
  /** How long to wait for attachment copies the PC app is still downloading (default 60 s). */
  attachmentWaitMs?: number;
  /** Memory card summaries: exchanges per engine call, and how long the last one waits for company. */
  summaryBatch?: { size?: number; waitMs?: number };
}

type ChatPayload = JobPayloadMap['chat'];

const HISTORY_LIMIT = 12;
/** Realtime messages are a metered resource (Supabase): batch text deltas for this long. */
const STREAM_COALESCE_MS = 250; // measured: 98 -> 19 broadcasts for a ~470-char reply; 4 updates/s still reads as streaming
const HISTORY_CHARS = 2000;

const FAST_LANE_ACTIONS = new Set(['confirm.approve', 'confirm.reject', 'secure.submit', 'secure.cancel']);

function isFastLaneAction(job: JobRow): boolean {
  if (job.kind !== 'chat') return false;
  const a = (job.payload as { action?: { action?: unknown } } | null)?.action?.action;
  return typeof a === 'string' && FAST_LANE_ACTIONS.has(a);
}

async function defaultProbeBrowser(egoUsable: boolean): Promise<{ browser: BrowserKind | null; driver?: BrowserDriver }> {
  const browser = await detectBrowser({ egoUsable });
  if (!browser) return { browser: null };
  const [egoBin, asideBin] = await Promise.all([browserBinary('ego'), browserBinary('aside')]);
  return { browser, driver: createBrowserDriver({ egoBin, asideBin }) };
}

export class JobProcessor {
  private reclassifying = false;

  private readonly langs: LanguageResolver;
  private readonly summaries: SummaryBatcher;

  constructor(private readonly d: ProcessorDeps) {
    this.langs = new LanguageResolver(d.sb, d.userId, () => this.now().getTime());
    this.summaries = new SummaryBatcher({ engines: d.engines, onError: (e) => d.log.debug('memory summary failed', errMessage(e)), ...d.summaryBatch });
  }

  /** Forget the exchanges still waiting for a summary (shutdown): their pages keep the first title. */
  stopSummaries(): void {
    this.summaries.stop();
  }

  /** The user's language (profiles.locale), cached for a few minutes. */
  language(): Promise<Language> {
    return this.langs.get();
  }

  private now(): Date {
    return this.d.now ? this.d.now() : new Date();
  }

  isFastLane = (job: JobRow): boolean => isFastLaneAction(job);

  private activeJobs = 0;

  /** True while any job is being handled (background work such as the memory backfill waits for a quiet moment). */
  get busy(): boolean {
    return this.activeJobs > 0;
  }

  async handle(v: VerifiedJob, signal: AbortSignal): Promise<JobHandlerResult> {
    this.activeJobs++;
    try {
      return await this.dispatch(v, signal);
    } finally {
      this.activeJobs--;
    }
  }

  private async dispatch(v: VerifiedJob, signal: AbortSignal): Promise<JobHandlerResult> {
    switch (v.kind) {
      case 'chat': {
        const p = v.payload as ChatPayload;
        if (p.action?.action === 'confirm.approve' || p.action?.action === 'confirm.reject') return this.handleConfirm(p);
        if (p.action?.action === 'secure.submit' || p.action?.action === 'secure.cancel') {
          try {
            return await this.handleSecure(p);
          } finally {
            await eraseSealedContext(this.d.sb, this.d.log, v.job.id, p);
          }
        }
        await this.assertNotNotes(v.job.conversation_id);
        return this.runChat(v, p, signal);
      }
      case 'memory_list':
        return this.memoryJob(async () => {
          const p = v.payload as JobPayloadMap['memory_list'];
          const r = await this.d.memory.list(p.limit ?? 50);
          return { items: r.items as unknown as Json, total: r.items.length };
        });
      case 'memory_search':
        return this.memoryJob(async () => {
          const p = v.payload as JobPayloadMap['memory_search'];
          const r = await this.d.memory.search(p.query, p.limit ?? 20);
          return { items: r.items as unknown as Json, total: r.items.length };
        });
      case 'memory_delete':
        return this.memoryJob(async () => {
          const p = v.payload as JobPayloadMap['memory_delete'];
          await this.d.memory.deletePage(p.page_path);
          return { deleted: p.page_path };
        });
      case 'wiki_graph':
        return this.wikiJob(async (w) => (await w.graph((v.payload as JobPayloadMap['wiki_graph']).limit)) as unknown as Json);
      case 'wiki_page':
        return this.wikiJob(async (w) => {
          const page = await w.page((v.payload as JobPayloadMap['wiki_page']).id);
          if (!page) throw new Error('page_not_found');
          return page as unknown as Json;
        });
      case 'wiki_search':
        return this.wikiJob(async (w) => {
          const p = v.payload as JobPayloadMap['wiki_search'];
          return { nodes: await w.search(p.query, p.limit ?? 20) } as unknown as Json;
        });
      case 'wiki_delete':
        return this.wikiJob(async (w) => {
          const p = v.payload as JobPayloadMap['wiki_delete'];
          await w.forget(p.id);
          return { deleted: p.id };
        });
      case 'handoff':
        await this.assertNotNotes(v.job.conversation_id);
        return this.handoffJob(v);
    }
  }

  /**
   * 보관소 (kind 'notes') is notes-to-self: the agent never answers there. Clients do not submit jobs for it,
   * so a job that names one is a bug or abuse: fail it without touching an engine or writing any message.
   */
  private async assertNotNotes(conversationId: string | null): Promise<void> {
    if (!conversationId) return;
    const conv = await this.d.sb.from('conversations').select('kind').eq('id', conversationId).maybeSingle();
    if (conv.data && (conv.data as { kind?: string }).kind === 'notes') {
      const lang = await this.langs.get();
      throw new JobFailure(rt(lang, 'notesNoAnswer', { agent: await this.agentName(lang) }), 'notes_conversation');
    }
  }

  // ---- memory / handoff jobs ----------------------------------------------

  private async memoryJob(fn: () => Promise<Json>): Promise<JobHandlerResult> {
    if (!this.d.memory.ready) throw new JobFailure(`memory_${this.d.memory.current}`, 'memory_unavailable');
    try {
      return { result: await fn() };
    } catch (e) {
      throw new JobFailure(errMessage(e), 'memory_failed');
    }
  }

  private async wikiJob(fn: (w: WikiService) => Promise<Json>): Promise<JobHandlerResult> {
    const w = this.d.wiki;
    if (!w?.enabled) throw new JobFailure('memory_off', 'memory_unavailable');
    try {
      return { result: await fn(w) };
    } catch (e) {
      throw new JobFailure(errMessage(e), 'memory_failed');
    }
  }

  private async handoffJob(v: VerifiedJob): Promise<JobHandlerResult> {
    const p = v.payload as JobPayloadMap['handoff'];
    const convId = v.job.conversation_id;
    const lang = await this.langs.get();
    const history = convId ? await this.loadHistory(convId, v.job, null) : [];
    const text = [p.summary?.trim(), history.length ? historyBlock(history.slice(-8), lang) : ''].filter(Boolean).join('\n\n') || rt(lang, 'noPriorChat');
    let recorded = false;
    if (convId) {
      await this.d.sessions.setPendingHandoff(convId, { from: p.from_engine, to: p.to_engine, text });
      if (this.d.memory.ready) recorded = await this.d.memory.beginHandoff(this.d.memory.scope(null), convId, text);
    }
    return { result: { from: p.from_engine, to: p.to_engine, recorded_in_memory: recorded } };
  }

  // ---- confirm_action (GUI-9) ---------------------------------------------

  private handleConfirm(p: ChatPayload): JobHandlerResult {
    const a = p.action!;
    const approved = a.action === 'confirm.approve';
    const resolved = this.d.confirm.resolve(a.surfaceId, approved);
    return { result: { surface_id: a.surfaceId, approved, resolved, stale: !resolved } };
  }

  // ---- sealed identity values (정부24) -------------------------------------

  /** Opens a sealed submission into the vault. The seal is only opened while a tool call waits for it; values never leave the vault. */
  private async handleSecure(p: ChatPayload): Promise<JobHandlerResult> {
    const a = p.action!;
    const id = a.surfaceId;
    if (a.action === 'secure.cancel') {
      const resolved = this.d.vault.cancel(id);
      return { result: { surface_id: id, ...(resolved ? { cancelled: true } : {}), resolved, stale: !resolved } };
    }
    if (!this.d.vault.isWaiting(id)) return { result: { surface_id: id, resolved: false, stale: true } };
    const sealed = (a.context as { sealed?: unknown } | null | undefined)?.sealed;
    let opened: { method?: string | null; values: Record<string, string> } | null = null;
    try {
      if (typeof sealed !== 'string') throw new Error('no seal');
      const key = await readFileKey(this.d.sb);
      if (!key) throw new Error('no file key');
      const v = (await openSealedJson(key, sealed)) as { method?: unknown; values?: unknown } | null;
      if (v && typeof v === 'object' && v.values && typeof v.values === 'object' && !Array.isArray(v.values)) {
        opened = { method: typeof v.method === 'string' ? v.method : null, values: v.values as Record<string, string> };
      }
    } catch {
      opened = null; // never log: the error may carry nothing, but the seal is not worth a trace
    }
    if (!opened) {
      const resolved = this.d.vault.invalid(id);
      return { result: { surface_id: id, resolved, invalid: true, ...(resolved ? {} : { stale: true }) } };
    }
    const resolved = this.d.vault.submit(id, opened);
    return { result: { surface_id: id, resolved, stale: !resolved } };
  }

  /**
   * The job row is the only place the sealed values were kept: once handled (opened, stale or invalid), the seal is
   * dropped from it so nothing about the identity stays on the server, not even as ciphertext.
   */
  // ---- chat ----------------------------------------------------------------

  private pickEngine(requested: Engine | undefined): Engine | null {
    // a request for an engine Tarry no longer offers (Ollama) falls back instead of failing the chat
    if (requested && isOfferedEngine(requested)) return requested;
    return this.d.engines.current;
  }

  /** The agent's name: the user's own, or the language's default (태리 / Tarry) while never renamed. */
  private async agentName(lang: Language): Promise<string> {
    const { data } = await this.d.sb.from('agent_profiles').select('name').eq('user_id', this.d.userId).maybeSingle();
    return displayAgentName(data?.name, lang);
  }

  /**
   * Give the conversation a title that summarizes it (after the first exchange, then at a few
   * milestones). Runs after the reply, never blocks or fails the job. Without a usable engine
   * an untitled conversation gets the first line of its first message instead.
   */
  private async retitle(conversationId: string | null, engine: Engine | null, cwd: string, lang: Language): Promise<void> {
    if (!conversationId) return;
    const conv = await this.d.sb.from('conversations').select('title, kind').eq('id', conversationId).maybeSingle();
    if (conv.error || !conv.data) return;
    if ((conv.data as { kind?: string }).kind === 'notes') return; // 보관소 keeps its fixed name
    const current = (conv.data.title as string | null) ?? null;
    const rows = await this.d.sb
      .from('messages')
      .select('role, content')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(80);
    if (rows.error) return;
    const msgs = (rows.data ?? [])
      .filter((m) => (m.role === 'user' || m.role === 'agent') && typeof m.content === 'string' && m.content.trim())
      .map((m) => ({ role: m.role as TitleMessage['role'], content: m.content as string }));
    const userMsgs = msgs.filter((m) => m.role === 'user');
    if (userMsgs.length === 0 || !shouldRetitle(current, userMsgs.length)) return;

    let next: string | null = null;
    if (engine && this.d.engines.isAvailable(engine)) {
      try {
        const answer = await this.d.engines.oneShot(engine, titlePrompt(msgs, await this.agentName(lang), lang), { cwd, timeoutMs: 45_000, lang, kind: 'title' });
        next = parseTitle(answer);
      } catch (e) {
        this.d.log.warn('conversation title failed', errMessage(e));
      }
    }
    if (!next && !current?.trim()) next = fallbackTitle(userMsgs[0]!.content, lang);
    if (!next || next === current) return;
    const up = await this.d.sb
      .from('conversations')
      .update({ title: next, updated_at: new Date().toISOString() })
      .eq('id', conversationId);
    if (up.error) this.d.log.warn('conversation title not saved', up.error.message);
  }

  /** Prompt text for the engine: the user's words, or a description of the A2UI action they triggered. */
  private userText(p: ChatPayload, lang: Language): string {
    const parts: string[] = [];
    if (p.prompt?.trim()) parts.push(p.prompt.trim());
    if (p.action) {
      const ctx = JSON.stringify(p.action.context ?? {});
      parts.push(rt(lang, 'surfaceAction', { surface: p.action.surfaceId, action: p.action.action, input: ctx.length > 6000 ? `${ctx.slice(0, 6000)}…` : ctx }));
    }
    return parts.join('\n\n');
  }

  /**
   * The bubble the user commented on. It only counts when it is a text message of this same user and conversation,
   * so a forged id in a payload cannot pull in someone else's (or another chat's) text. Anything off means no block.
   */
  private async loadReplyTarget(id: string | undefined, job: JobRow): Promise<{ text: string; by: 'agent' | 'user' } | null> {
    if (!id) return null;
    let q = this.d.sb.from('messages').select('role,content').eq('id', id).eq('user_id', this.d.userId);
    q = job.conversation_id ? q.eq('conversation_id', job.conversation_id) : q.is('conversation_id', null);
    const { data } = await q.maybeSingle();
    if (!data || (data.role !== 'agent' && data.role !== 'user') || !data.content?.trim()) return null;
    return { text: data.content, by: data.role };
  }

  /** The note that was open next to the small chat. Only the user's own; gone or not found means no block. */
  private async loadOpenNote(id: string | undefined): Promise<{ id: string; content: string } | null> {
    if (!id) return null;
    const { data } = await this.d.sb.from('notepad_notes').select('id,content').eq('id', id).eq('user_id', this.d.userId).maybeSingle();
    return data ? { id: data.id as string, content: String(data.content ?? '') } : null;
  }

  private async loadHistory(conversationId: string, job: JobRow, limit: number | null = HISTORY_LIMIT): Promise<HistoryMessage[]> {
    let q = this.d.sb
      .from('messages')
      .select('id,role,content,status,created_at')
      .eq('conversation_id', conversationId)
      .lt('created_at', job.created_at)
      .order('created_at', { ascending: false })
      .limit(limit ?? HISTORY_LIMIT);
    if (job.message_id) q = q.neq('id', job.message_id);
    const { data } = await q;
    const rows = (data ?? []).filter((m) => m.status === 'complete' && m.content.trim() !== '').reverse();
    // `/mcp` and its reply are runtime output, not conversation the engine should see.
    const out: HistoryMessage[] = [];
    let skipReply = false;
    for (const m of rows) {
      if (m.role === 'user') {
        const cmd = parseSlashCommand(m.content);
        skipReply = cmd?.name === 'mcp' && cmd.rest === '';
        if (skipReply) continue;
      } else if (skipReply) {
        skipReply = false;
        continue;
      }
      out.push({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content.slice(0, HISTORY_CHARS) });
    }
    return out;
  }

  private async lastEngineOf(conversationId: string): Promise<Engine | undefined> {
    const known = this.d.sessions.get(conversationId)?.lastEngine;
    if (known) return known;
    const { data } = await this.d.sb
      .from('messages')
      .select('engine')
      .eq('conversation_id', conversationId)
      .eq('role', 'agent')
      .eq('status', 'complete')
      .not('engine', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const parsed = EngineSchema.safeParse(data?.engine);
    return parsed.success ? parsed.data : undefined;
  }

  private categorizer(preferred: Engine | null, cwd: string, signal: AbortSignal, lang: Language): Categorizer {
    return async (meta, existing) => {
      const engine = preferred && this.d.engines.isAvailable(preferred) ? preferred : this.d.engines.current;
      if (!engine) return null;
      const answer = await this.d.engines.oneShot(engine, categorizePrompt(meta, existing, lang), { cwd, signal, timeoutMs: 45_000, lang, kind: 'bookmark' });
      return parseCategory(answer);
    };
  }

  /** BM-7: retry classification of 미분류 bookmarks (call when an engine becomes available). */
  async reclassify(signal: AbortSignal): Promise<number> {
    if (this.reclassifying || !this.d.engines.current) return 0;
    this.reclassifying = true;
    try {
      const cwd = join(resolveStateDir(this.d.getConfig()), 'assistant');
      const lang = await this.langs.get();
      return await reclassifyUncategorized(
        { sb: this.d.sb, userId: this.d.userId, categorize: this.categorizer(null, cwd, signal, lang) },
        20,
      );
    } catch (e) {
      this.d.log.warn('reclassify failed', errMessage(e));
      return 0;
    } finally {
      this.reclassifying = false;
    }
  }

  private async runChat(v: VerifiedJob, p: ChatPayload, signal: AbortSignal): Promise<JobHandlerResult> {
    const { job } = v;
    const config = this.d.getConfig();
    const lang = await this.langs.get();
    const userText = this.userText(p, lang);
    // a message with files is always a question for the engine: never the /mcp report or a bookmark drop
    const hasFiles = (p.attachment_transfer_ids?.length ?? 0) > 0;
    const slash = p.prompt !== undefined && !p.action && !hasFiles ? parseSlashCommand(p.prompt) : null;
    if (slash?.name === 'mcp' && slash.rest === '') return this.runMcpCommand(v, lang, signal);
    const linkDrop = p.prompt !== undefined && !p.action && !hasFiles && isLinkDrop(p.prompt);
    const requested = p.engine ?? (EngineSchema.safeParse(job.engine).success ? (job.engine as Engine) : undefined);
    const engine = this.pickEngine(requested);

    if (!linkDrop) {
      if (!engine) throw new JobFailure(rt(lang, 'noEngine'), 'no_engine');
      if (!this.d.engines.isAvailable(engine)) throw new JobFailure(rt(lang, 'engineUnavailableNow', { engine }), 'engine_unavailable');
    }

    const stateDir = resolveStateDir(config);
    let ws;
    try {
      ws = await resolveWorkspace(p.workspace, config.workspaces, join(stateDir, 'assistant'), lang);
    } catch (e) {
      throw new JobFailure(e instanceof WorkspaceError ? e.message : errMessage(e), 'workspace_denied');
    }
    // a chat works in the private folder plus every folder the user allowed; a job for one folder stays in it
    const { folders, missing } = p.workspace ? { folders: [], missing: [] } : await resolveFolders(config.workspaces);
    if (missing.length) this.d.log.warn('allowed folders not usable', { count: missing.length });

    const runId = randomUUID();
    const messageId = randomUUID();
    const convId = job.conversation_id;
    const ids = { runId, threadId: convId ?? job.id, messageId };
    const timezone = config.timezone ?? systemTimezone();

    const ins = await this.d.sb.from('messages').insert({
      id: messageId,
      user_id: this.d.userId,
      conversation_id: convId,
      role: 'agent',
      content: '',
      engine: engine ?? null,
      device_id: this.d.deviceId,
      run_id: runId,
      status: 'streaming',
      surface_ids: [],
    });
    if (ins.error) throw new JobFailure(rt(lang, 'replyNotCreated', { error: ins.error.message }), 'persist_failed');

    // coalesce streamed deltas: each event is one Realtime message to the other devices
    const emitter = new RunEmitter(this.d.hub, ids, { coalesceMs: STREAM_COALESCE_MS });
    const render = new RenderSession(emitter);
    render.lang = lang;
    render.persistRef = (surfaceId, event) => this.persistSurface(messageId, render, surfaceId, event);
    emitter.runStarted();

    const toolCtx: ToolContext = {
      userId: this.d.userId,
      deviceId: this.d.deviceId,
      sb: this.d.sb,
      timezone,
      now: () => this.now(),
      conversationId: convId,
      runId,
      signal,
      render,
      confirm: this.d.confirm,
      vault: this.d.vault,
      ...(this.d.govOpensAt !== undefined ? { govOpensAt: this.d.govOpensAt } : {}),
      stateDir,
      catalog: this.d.catalog,
      fetchOg: this.d.fetchOg,
      confirmTimeoutMs: this.d.confirmTimeoutMs ?? 10 * 60_000,
      lang,
      attachmentsDir: resolveAttachmentsDir(config),
      workDir: ws.cwd,
      folders,
      ...(config.relayUrl ? { storage: createRelayUploader({ baseUrl: config.relayUrl, sb: this.d.sb, deviceId: this.d.deviceId }) } : {}),
      ...(this.d.wiki ? { wiki: this.d.wiki } : {}),
      ...(this.d.gmail ? { gmail: this.d.gmail } : {}),
    };
    const mcpHandle = !linkDrop && engine && engine !== 'ollama' ? this.d.mcp.register(toolCtx) : null;

    try {
      if (linkDrop) {
        const reply = await handleLinkDrop(
          {
            sb: this.d.sb,
            userId: this.d.userId,
            fetchOg: this.d.fetchOg,
            categorize: this.categorizer(engine && this.d.engines.isAvailable(engine) ? engine : null, ws.cwd, signal, lang),
            sink: emitter,
            newId: () => randomUUID().slice(0, 8),
            lang,
          },
          extractUrls(p.prompt as string),
        );
        emitter.appendText(reply);
      } else {
        await this.engineTurn({ v, p, engine: engine as Engine, ws, emitter, toolCtx, mcp: mcpHandle, userText, signal, timezone, lang });
      }

      const content = emitter.fullText.trim() || (render.surfaceIds().length ? '' : rt(lang, 'emptyReply'));
      if (!emitter.fullText.trim() && content) emitter.appendText(content);
      await this.finalize(messageId, emitter.fullText, render, 'complete');
      emitter.runFinished({ messageId, engine: engine ?? null, surfaces: render.surfaceIds(), uiFallback: render.fellBackToText });
      void this.retitle(convId, engine && this.d.engines.isAvailable(engine) ? engine : this.d.engines.current, ws.cwd, lang)
        .catch((e) => this.d.log.warn('conversation title failed', errMessage(e)));
      return {
        result: {
          run_id: runId,
          message_id: messageId,
          engine: engine ?? null,
          surfaces: render.surfaceIds(),
          ui_fallback: render.fellBackToText,
          intent: linkDrop ? 'bookmark' : 'chat',
        },
      };
    } catch (e) {
      const aborted = e instanceof EngineError && e.code === 'aborted';
      const msg = aborted ? rt(lang, 'runtimeAborted') : errMessage(e);
      await this.finalize(messageId, emitter.fullText, render, 'error').catch(() => undefined);
      emitter.runError(msg, e instanceof EngineError ? e.code : 'failed');
      // the engine just failed (credits, quota...): only name an untitled conversation from its first message
      void this.retitle(convId, null, ws.cwd, lang).catch(() => undefined);
      throw new JobFailure(msg, e instanceof EngineError ? e.code : 'failed');
    } finally {
      mcpHandle?.dispose();
      this.d.confirm.abortAll();
      this.d.vault.abortRun(runId);
    }
  }

  /** `/mcp`: the runtime answers by itself. Checks run in parallel; one failing server never fails the reply. */
  private async runMcpCommand(v: VerifiedJob, lang: Language, signal: AbortSignal): Promise<JobHandlerResult> {
    const convId = v.job.conversation_id;
    const runId = randomUUID();
    const messageId = randomUUID();
    const ins = await this.d.sb.from('messages').insert({
      id: messageId,
      user_id: this.d.userId,
      conversation_id: convId,
      role: 'agent',
      content: '',
      engine: null,
      device_id: this.d.deviceId,
      run_id: runId,
      status: 'streaming',
      surface_ids: [],
    });
    if (ins.error) throw new JobFailure(rt(lang, 'replyNotCreated', { error: ins.error.message }), 'persist_failed');

    const emitter = new RunEmitter(this.d.hub, { runId, threadId: convId ?? v.job.id, messageId }, { coalesceMs: STREAM_COALESCE_MS });
    const render = new RenderSession(emitter);
    render.lang = lang;
    emitter.runStarted();
    try {
      const report = await this.mcpStatusReport(lang, signal);
      if (signal.aborted) throw new EngineError('aborted', 'aborted');
      emitter.appendText(report);
      await this.finalize(messageId, emitter.fullText, render, 'complete');
      emitter.runFinished({ messageId, engine: null, surfaces: [], uiFallback: false });
      return { result: { run_id: runId, message_id: messageId, engine: null, surfaces: [], ui_fallback: false, intent: 'command' } };
    } catch (e) {
      const aborted = e instanceof EngineError && e.code === 'aborted';
      const msg = aborted ? rt(lang, 'runtimeAborted') : errMessage(e);
      await this.finalize(messageId, emitter.fullText, render, 'error').catch(() => undefined);
      emitter.runError(msg, aborted ? 'aborted' : 'failed');
      throw new JobFailure(msg, aborted ? 'aborted' : 'failed');
    }
  }

  private async mcpStatusReport(lang: Language, signal: AbortSignal): Promise<string> {
    // Tarry's own server lists exactly TOOL_DEFS (see McpGateway.buildServer).
    const rows: McpReportRow[] = [{ name: 'tarry', type: 'builtin', enabled: true, check: { ok: true, tools: TOOL_DEFS.length } }];
    const view = await this.d.catalog.list().catch((e) => {
      this.d.log.warn('could not list MCP servers for /mcp', { error: errMessage(e) });
      return null;
    });
    const specs = (await this.prepareCapabilities()).mcpServers;
    const checks = await Promise.all(
      (view?.mcp ?? []).map(async (m): Promise<McpCheck | undefined> => {
        if (!m.enabled) return undefined;
        const spec = specs[m.name];
        return spec ? checkMcpServer(spec, undefined, signal) : { ok: false, reason: 'unavailable' };
      }),
    );
    (view?.mcp ?? []).forEach((m, i) => {
      const check = checks[i];
      rows.push({ name: m.name, type: m.type, enabled: m.enabled, ...(check ? { check } : {}) });
    });
    return mcpReport(rows, lang);
  }

  /** A registry problem never fails a chat run: it goes ahead without skills or MCP servers. */
  private async prepareCapabilities(): Promise<RunCapabilities> {
    try {
      return await this.d.catalog.prepareRun();
    } catch (e) {
      this.d.log.warn('could not prepare skills and MCP servers for this run', { error: errMessage(e) });
      return NO_CAPABILITIES;
    }
  }

  private async engineTurn(a: {
    v: VerifiedJob;
    p: ChatPayload;
    engine: Engine;
    ws: { cwd: string; name: string | null };
    emitter: RunEmitter;
    toolCtx: ToolContext;
    mcp: { url: string; token: string } | null;
    userText: string;
    signal: AbortSignal;
    timezone: string;
    lang: Language;
  }): Promise<void> {
    const { job } = a.v;
    const convId = job.conversation_id;
    const scope = this.d.memory.scope(a.ws.name);
    const noMemory = isNoMemoryRequest(a.userText);
    const useMemory = this.d.memory.ready && !noMemory;

    // MEM-3: relevant memories, labelled as untrusted. A message that is only files has no text to search with.
    const hits = useMemory && a.userText.trim() !== '' ? await this.d.memory.query(a.userText, scope) : [];
    const memory = memoryBlock(hits.map((h) => ({ path: h.path, text: h.text, trust: h.trust })), a.lang);
    // the wiki (보관소 and what was remembered): not for "don't remember" requests, files-only messages or when it is off
    const wikiItems = this.d.wiki?.enabled && !noMemory && a.userText.trim() !== '' ? await this.d.wiki.context(a.userText) : [];
    const wiki = wikiBlock(wikiItems, a.lang);

    const history = convId ? await this.loadHistory(convId, job) : [];

    // MEM-4: engine switched inside this conversation -> hand the work over.
    let handoff = '';
    if (convId) {
      const pending = await this.d.sessions.takePendingHandoff(convId, a.engine);
      const last = pending?.from ?? (await this.lastEngineOf(convId));
      if (last && last !== a.engine) {
        const text = pending?.text ?? (history.length ? historyBlock(history.slice(-8), a.lang) : rt(a.lang, 'noPriorChat'));
        handoff = handoffBlock(text, last, a.engine, a.lang);
        if (!pending && useMemory) await this.d.memory.beginHandoff(scope, convId, text);
        a.emitter.toolCall(`handoff-${a.emitter.ids.runId.slice(0, 8)}`, 'handoff', { from: last, to: a.engine }, rt(a.lang, 'handoffTaken', { engine: last }));
      }
    }

    const sessionId = convId ? this.d.sessions.sessionFor(convId, a.engine, a.ws.cwd) : null;
    const agentName = await this.agentName(a.lang);
    const now = this.now();
    const base = await this.prepareCapabilities();
    let probe: { browser: BrowserKind | null; driver?: BrowserDriver } = { browser: null };
    try {
      // ego counts only when its skill is on and the engine may run it (writes allowed); otherwise Aside
      const egoUsable = base.egoBrowser && this.d.getConfig().engines.allowWrites;
      probe = await (this.d.probeBrowser ?? defaultProbeBrowser)(egoUsable);
    } catch (e) {
      this.d.log.warn('browser detection failed', { error: errMessage(e) });
    }
    a.toolCtx.browser = probe.browser;
    if (probe.driver) a.toolCtx.driver = probe.driver;
    const capabilities: RunCapabilities = probe.browser === 'aside' ? { ...base, asideInstalled: true } : base;
    const systemPrompt = buildSystemPrompt({
      agentName,
      now,
      timezone: a.timezone,
      workspaceName: a.ws.name,
      memoryEnabled: useMemory,
      lang: a.lang,
      ...(a.engine === 'ollama' ? { skills: capabilities.skills } : {}),
      egoHint: !capabilities.egoInstalled && a.v.deviceId === this.d.deviceId,
    });
    // the name and the clock also ride with the message: a resumed session never sees a new system prompt
    const context = turnContextBlock({ agentName, now, timezone: a.timezone, lang: a.lang, ...this.folderContext(a.engine, a.ws, a.toolCtx.folders ?? []) });
    // the engine acts on the rewritten text; memory and history keep what the user typed
    // files travel with the prompt only: history and memory keep what the user typed
    const attachmentIds = a.p.attachment_transfer_ids ?? [];
    const { found, missing } = attachmentIds.length
      ? await resolveAttachments(resolveAttachmentsDir(this.d.getConfig()), attachmentIds, { waitMs: this.d.attachmentWaitMs, signal: a.signal })
      : { found: [], missing: [] };
    if (missing.length) this.d.log.warn('attachments not received', { missing: missing.length });
    const attachments = attachmentsBlock(found, missing, a.lang);
    // like files, the quoted bubble rides with the prompt only: history and memory keep what the user typed
    const target = await this.loadReplyTarget(a.p.reply_to_message_id, job);
    const reply = target ? replyBlock(target.text, a.lang, target.by) : '';
    const openNote = await this.loadOpenNote(a.p.open_note_id);
    const note = openNote ? openNoteBlock(openNote, a.lang) : '';
    const prompt = composePrompt({ handoff, memory, wiki, context, attachments, note, reply, user: await expandSkillCommand(a.userText, capabilities, a.engine, a.lang) });

    const res = await this.d.engines.run(
      a.engine,
      { prompt, systemPrompt, cwd: a.ws.cwd, folders: a.toolCtx.folders ?? [], sessionId, history, mcp: a.mcp, tools: a.toolCtx, signal: a.signal, lang: a.lang, capabilities, ...(found.length ? { attachments: found } : {}) },
      a.emitter,
    );
    if (!a.emitter.fullText.trim() && res.finalText) a.emitter.appendText(res.finalText);
    if (res.modelFallback?.first) a.emitter.appendText('\n\n' + rt(a.lang, 'modelUnavailable', { model: res.modelFallback.model }));
    if (convId) {
      await this.d.sessions.record(convId, a.engine, a.ws.cwd, res.sessionId);
      // A long session is sent whole with every message. Past the limit it is let go: the next message starts a
      // new one from the recent messages and memory.
      const limit = this.d.getConfig().engines.sessionMaxContextTokens;
      if ((res.contextTokens ?? 0) > limit) {
        this.d.log.info('chat session grew past the limit; the next message starts a new one', { conversationId: convId, contextTokens: res.contextTokens, limit });
        await this.d.sessions.dropSession(convId, a.engine);
      }
    }

    // MEM-5: Tarry's engines run without ai-memory hooks (and Claude's own auto-memory is off), so Tarry
    // records the exchange itself, whichever engine answered.
    if (useMemory && a.userText.trim() !== '' && a.emitter.fullText.trim()) {
      const day = this.now().toISOString().slice(0, 10);
      const path = `conversations/${day}/${a.emitter.ids.runId}.md`;
      const rest = `## ${rt(a.lang, 'memoryUser')}\n${a.userText}\n\n## ${rt(a.lang, 'memoryAssistant')}\n${a.emitter.fullText}`;
      void this.recordMemory(scope, { path, rest, userText: a.userText, answer: a.emitter.fullText, engine: a.engine, cwd: a.ws.cwd, lang: a.lang });
    }
  }

  /** What the engine is told about folders. Ollama has no file tools; only Claude can run the `open` commands. */
  private folderContext(engine: Engine, ws: ResolvedWorkspace, folders: string[]): { folders?: string[]; canWrite?: boolean; openDir?: string } {
    if (engine === 'ollama') return {};
    const canOpen = engine === 'claude-code' && process.platform === 'darwin' && openFolderCommands([ws.cwd]).length > 0;
    return { folders, canWrite: this.d.getConfig().engines.allowWrites, ...(canOpen ? { openDir: ws.cwd } : {}) };
  }

  /**
   * Store the exchange at once (the question names the page), then ask the engine that answered for a short
   * title and description and rewrite the page with them. Off the reply's path; any failure keeps the first page.
   */
  private async recordMemory(
    scope: MemoryScope,
    m: { path: string; rest: string; userText: string; answer: string; engine: Engine; cwd: string; lang: Language },
  ): Promise<void> {
    const fallbackTitle = m.userText.trim().split('\n')[0]!.slice(0, 80);
    const wrote = await this.d.memory.writePage(scope, { path: m.path, kind: 'conversation', title: fallbackTitle, abstract: m.userText.slice(0, 120), body: m.rest });
    // a remembered exchange is a new source for the wiki
    if (wrote && this.d.wiki?.enabled) this.d.wiki.requestSync();
    if (!wrote || !this.d.engines.isAvailable(m.engine)) return;
    // the card's title and description come later, several exchanges per engine call
    this.summaries.add({
      text: `${rt(m.lang, 'memoryUser')}: ${sanitizeForPrompt(m.userText, 600)}\n${rt(m.lang, 'memoryAssistant')}: ${sanitizeForPrompt(m.answer, 1200)}`,
      engine: m.engine,
      cwd: m.cwd,
      lang: m.lang,
      apply: async (summary) => {
        await this.d.memory.writePage(scope, { path: m.path, kind: 'conversation', title: summary.title, description: summary.description, abstract: summary.title, body: m.rest });
      },
    });
  }

  /** Summarize the exchanges that are still waiting for their card text (tests, and before a planned stop). */
  flushSummaries(): Promise<void> {
    return this.summaries.flush();
  }

  /**
   * Upsert a surface row. With `event` (oversized ACTIVITY_SNAPSHOT sent by ref) the full AG-UI event is stored
   * in the row's `event` column, which is where clients look it up (wire contract). Needs `ui_surfaces.event`
   * (jsonb); when that column is missing the event cannot be stored and null is returned (the hub truncates).
   */
  private async persistSurface(
    messageId: string,
    render: RenderSession,
    surfaceId: string,
    event?: Record<string, unknown>,
  ): Promise<{ table: string; id: string } | null> {
    const rec = render.records().find((r) => r.surfaceId === surfaceId);
    if (!rec) return null;
    const { data, error } = await this.d.sb
      .from('ui_surfaces')
      .upsert(
        {
          user_id: this.d.userId,
          message_id: messageId,
          surface_id: rec.surfaceId,
          catalog_id: rec.catalogId,
          a2ui_version: rec.version.replace(/^v/, ''),
          operations: rec.operations as Json,
          data_model: (rec.dataModel ?? {}) as Json,
          ...(event ? { event: event as Json } : {}),
        } as never,
        { onConflict: 'message_id,surface_id' },
      )
      .select('id')
      .single();
    if (error) {
      if (event) {
        this.d.log.warn('ui_surfaces.event column unavailable; large event cannot be sent by ref', error.message);
        return null;
      }
      throw new Error(`ui_surfaces: ${error.message}`);
    }
    return { table: 'ui_surfaces', id: data.id };
  }

  /** GUI-12 / RUN_FINISHED: store surfaces first, then the final message (clients load both on update). */
  private async finalize(messageId: string, text: string, render: RenderSession, status: 'complete' | 'error'): Promise<void> {
    const ids: string[] = [];
    for (const rec of render.records()) {
      await this.persistSurface(messageId, render, rec.surfaceId);
      ids.push(rec.surfaceId);
    }
    const { error } = await this.d.sb
      .from('messages')
      .update({ content: text, status, surface_ids: ids, updated_at: new Date().toISOString() })
      .eq('id', messageId);
    if (error) throw new Error(`messages: ${error.message}`);
  }

  // ---- crash recovery ------------------------------------------------------

  /**
   * Jobs left `running` by a previous process were interrupted mid-way (tools may already have run), so they
   * are failed instead of silently re-executed; their half-written answers are marked as errors.
   */
  async recoverInterrupted(): Promise<number> {
    const { data: jobs } = await this.d.sb.from('agent_jobs').select('id').eq('user_id', this.d.userId).eq('status', 'running');
    const ids = (jobs ?? []).map((j) => j.id);
    if (ids.length) {
      await this.d.sb
        .from('agent_jobs')
        .update({ status: 'failed', error: rt(await this.langs.get(), 'interrupted'), finished_at: new Date().toISOString() })
        .in('id', ids)
        .eq('status', 'running');
    }
    await this.d.sb
      .from('messages')
      .update({ status: 'error' })
      .eq('user_id', this.d.userId)
      .eq('device_id', this.d.deviceId)
      .eq('status', 'streaming');
    return ids.length;
  }
}

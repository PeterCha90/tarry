import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { query as sdkQuery, type Options as SdkOptions, type PermissionMode } from '@anthropic-ai/claude-agent-sdk';
import type { RuntimeConfig } from '../config.js';
import { NO_CAPABILITIES } from '../catalog/active.js';
import { openFolderCommands } from './openFolder.js';
import { childEnv, probeVersion, resolveBinary } from './process.js';
import {
  clip,
  displayToolName,
  EngineError,
  isModelUnavailable,
  type AdapterInput,
  type AdapterResult,
  type AdapterSink,
  type EngineAdapter,
  type EngineInfo,
} from './types.js';
import { rt } from '../i18n.js';
import type { Language } from '@tarry/shared';

type J = Record<string, any>;

const EGO_COMMAND = 'ego-browser *';
const ASIDE_COMMAND = 'aside *';
const ASIDE_BASH_RULE = `Bash(${ASIDE_COMMAND})`;
const EGO_BASH_RULE = `Bash(${EGO_COMMAND})`;

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((b: J) => (b?.type === 'text' ? String(b.text ?? '') : b?.type ? `[${b.type}]` : ''))
      .filter(Boolean)
      .join('\n');
  }
  return content == null ? '' : JSON.stringify(content);
}

/**
 * Maps Claude Code `--output-format stream-json --include-partial-messages` lines to AG-UI calls.
 * Text and tool input stream from `stream_event`s; full `assistant` messages are only used as a fallback
 * for content that was not streamed (older CLIs / partial messages off).
 */
export class ClaudeStreamParser {
  sessionId?: string;
  finalText?: string;
  usage?: unknown;
  costUsd?: number;
  contextTokens?: number;
  error?: string;
  sawResult = false;

  private readonly streamedMessages = new Set<string>();
  private readonly started = new Set<string>();
  private readonly blocks = new Map<number, { type: string; id?: string }>();
  private textStreamed = false;
  /** Text of synthetic assistant messages, held back until the result shows whether the run failed. */
  private syntheticText = '';

  constructor(private readonly sink: AdapterSink, private readonly lang?: Language) {}

  feed(line: string): void {
    let o: J;
    try {
      o = JSON.parse(line) as J;
    } catch {
      return; // non-JSON noise
    }
    switch (o.type) {
      case 'system':
        if (o.subtype === 'init' && typeof o.session_id === 'string') this.sessionId = o.session_id;
        return;
      case 'stream_event':
        if (!o.parent_tool_use_id) this.onStreamEvent(o.event as J);
        return;
      case 'assistant':
        this.onAssistant(o);
        return;
      case 'user':
        this.onUser(o);
        return;
      case 'result':
        this.onResult(o);
        return;
      default:
        return; // rate_limit_event, etc.
    }
  }

  private onStreamEvent(e: J | undefined): void {
    if (!e) return;
    switch (e.type) {
      case 'message_start':
        if (typeof e.message?.id === 'string') this.streamedMessages.add(e.message.id);
        this.blocks.clear();
        return;
      case 'content_block_start': {
        const b = e.content_block as J;
        this.blocks.set(e.index, { type: b.type, id: b.id });
        if (b.type === 'tool_use' && typeof b.id === 'string') {
          this.started.add(b.id);
          this.sink.toolStart(b.id, displayToolName(String(b.name)));
        }
        return;
      }
      case 'content_block_delta': {
        const d = e.delta as J;
        const blk = this.blocks.get(e.index);
        if (d.type === 'text_delta' && typeof d.text === 'string') {
          this.textStreamed = true;
          this.sink.appendText(d.text);
        } else if (d.type === 'input_json_delta' && blk?.id && typeof d.partial_json === 'string') {
          this.sink.toolArgs(blk.id, d.partial_json);
        }
        return;
      }
      case 'content_block_stop': {
        const blk = this.blocks.get(e.index);
        if (blk?.type === 'tool_use' && blk.id) this.sink.toolEnd(blk.id);
        return;
      }
      default:
        return;
    }
  }

  private onAssistant(o: J): void {
    if (o.parent_tool_use_id) return;
    const msg = o.message as J | undefined;
    const u = msg?.usage as J | undefined;
    if (u) {
      const n = (v: unknown) => (typeof v === 'number' ? v : 0);
      const size = n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens);
      if (size > 0) this.contextTokens = size;
    }
    const streamed = typeof msg?.id === 'string' && this.streamedMessages.has(msg.id);
    // The SDK writes its own error sentence as a synthetic assistant message; hold it until the result says whether the run failed
    const synthetic = msg?.model === '<synthetic>';
    for (const b of (msg?.content ?? []) as J[]) {
      if (b.type === 'text' && !streamed && typeof b.text === 'string') {
        if (synthetic) {
          this.syntheticText += b.text;
          continue;
        }
        this.textStreamed = true;
        this.sink.appendText(b.text);
      } else if (b.type === 'tool_use' && typeof b.id === 'string' && !this.started.has(b.id)) {
        this.started.add(b.id);
        this.sink.toolCall(b.id, displayToolName(String(b.name)), b.input ?? {});
      }
    }
  }

  private onUser(o: J): void {
    const content = o.message?.content;
    if (!Array.isArray(content)) return;
    for (const b of content as J[]) {
      if (b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
        const text = clip(toolResultText(b.content), undefined, this.lang);
        this.sink.toolResult(b.tool_use_id, b.is_error ? rt(this.lang, 'toolError', { text }) : text);
      }
    }
  }

  private onResult(o: J): void {
    this.sawResult = true;
    const held = this.syntheticText;
    this.syntheticText = '';
    if (typeof o.session_id === 'string') this.sessionId = o.session_id;
    this.usage = o.usage;
    if (typeof o.total_cost_usd === 'number') this.costUsd = o.total_cost_usd;
    if (typeof o.result === 'string') this.finalText = o.result;
    if (o.is_error || (typeof o.subtype === 'string' && o.subtype !== 'success')) {
      this.error = (typeof o.result === 'string' && o.result) || String(o.subtype ?? 'error');
    } else if (held) {
      this.textStreamed = true;
      this.sink.appendText(held);
    } else if (!this.textStreamed && this.finalText) {
      this.textStreamed = true;
      this.sink.appendText(this.finalText);
    }
  }
}

/**
 * Options for the Claude Agent SDK. Tarry drives Claude through the SDK (not a bare `claude -p`
 * spawn) with the user's own API key: Agent SDK usage is what Anthropic's API credits cover,
 * including the monthly credits of Max plans. The SDK still runs the user's installed `claude`
 * binary (`pathToClaudeCodeExecutable`), unmodified, with its built-in login methods untouched.
 */
export function claudeQueryOptions(
  config: RuntimeConfig,
  input: AdapterInput,
  exePath: string,
  abortController: AbortController,
  platform: NodeJS.Platform = process.platform,
): SdkOptions {
  const e = config.engines;
  const caps = input.capabilities ?? NO_CAPABILITIES;
  // `tarry` is Tarry's own server: a registry entry with that name must never replace it or its token
  const registryServers = Object.entries(caps.mcpServers).filter(([name]) => name !== 'tarry');
  const allowWrites = e.allowWrites;
  // The SDK fails the whole query when `sandbox.enabled` is set on a platform without a sandbox (native Windows).
  const sandboxed = allowWrites && (platform === 'darwin' || platform === 'linux');
  const folders = input.folders ?? [];
  const openCommands = platform === 'darwin' ? openFolderCommands([input.cwd, ...folders]) : [];
  const excluded = [...(caps.egoBrowser ? [EGO_COMMAND] : []), ...(caps.asideInstalled ? [ASIDE_COMMAND] : []), ...openCommands];
  // No bare Write/Edit here: an allow rule covers every path. acceptEdits approves edits in cwd only.
  const allowed = [
    ...e.claudeAllowedTools,
    ...(input.mcp ? ['mcp__tarry'] : []),
    ...registryServers.map(([name]) => `mcp__${name}`),
    ...(sandboxed && caps.egoBrowser ? [EGO_BASH_RULE] : []),
    ...(sandboxed && caps.asideInstalled ? [ASIDE_BASH_RULE] : []),
    ...openCommands.map((c) => `Bash(${c})`),
  ];
  const configured: PermissionMode | undefined = e.claudePermissionMode === 'manual' ? 'default' : e.claudePermissionMode;
  const mode: PermissionMode | undefined = configured ?? (allowWrites ? 'acceptEdits' : undefined);
  const baseEnv = childEnv({ ANTHROPIC_API_KEY: e.anthropicApiKey });
  // ego-browser installs into ~/.local/bin, which a GUI-launched runtime often lacks on PATH
  const env =
    (caps.egoBrowser || caps.asideInstalled) && allowWrites
      ? { ...baseEnv, PATH: [baseEnv.PATH, join(homedir(), '.local', 'bin')].filter(Boolean).join(delimiter) }
      : baseEnv;
  // outside cwd: the folders the user allowed, and those of the attached files (~/.tarry/attachments/<id>/)
  const extraDirs = [...new Set([...folders, ...(input.attachments ?? []).map((a) => dirname(a.path))])];
  const mcpServers: NonNullable<SdkOptions['mcpServers']> = {
    // secrets in env/headers go only into the engine process options; nothing here is logged
    ...Object.fromEntries(
      registryServers.map(([name, spec]) => [
        name,
        spec.type === 'stdio'
          ? { type: 'stdio', command: spec.command, ...(spec.args ? { args: spec.args } : {}), ...(spec.env ? { env: spec.env } : {}) }
          : { type: spec.type, url: spec.url, ...(spec.headers ? { headers: spec.headers } : {}) },
      ]),
    ),
    ...(input.mcp ? { tarry: { type: 'http', url: input.mcp.url, headers: { Authorization: `Bearer ${input.mcp.token}` } } } : {}),
  };
  return {
    abortController,
    cwd: input.cwd,
    pathToClaudeCodeExecutable: exePath,
    // replaces the subprocess env: only the API key, never plan/OAuth credentials (see childEnv)
    // CLAUDE_* is stripped by childEnv, so the auto-memory switch is added after it. Tarry's memory is
    // ai-memory only: Claude Code's own auto-memory (~/.claude/projects/<cwd>/memory/*.md) stays off.
    env: { ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' },
    includePartialMessages: true,
    // Load no filesystem settings: the user's ~/.claude (plugins such as claude-mem, hooks, output
    // styles, model, CLAUDE.md) must not shape Tarry runs. Tarry passes what it needs explicitly.
    settingSources: [],
    // hard wall for file tools even if a mode would let an outside write through
    settings: { autoMemoryEnabled: false, ...(allowWrites ? { permissions: { blockWritesOutsideWorkingDirectories: true } } : {}) },
    // same prompt the CLI used (`-p --append-system-prompt`): Claude Code's preset plus Tarry's part
    // A plain completion needs neither Claude Code's long prompt nor its tools: both are sent, and paid for, on every call.
    ...(input.bare && input.systemPrompt
      ? { systemPrompt: input.systemPrompt, tools: [] }
      : { systemPrompt: { type: 'preset' as const, preset: 'claude_code' as const, ...(input.systemPrompt ? { append: input.systemPrompt } : {}) } }),
    ...(caps.pluginRoot ? { plugins: [{ type: 'local', path: caps.pluginRoot, skipMcpDiscovery: true }], skills: 'all' } : {}),
    ...(Object.keys(mcpServers).length ? { mcpServers } : {}),
    ...(extraDirs.length ? { additionalDirectories: extraDirs } : {}),
    ...(allowed.length ? { allowedTools: [...new Set(allowed)] } : {}),
    ...(mode ? { permissionMode: mode } : {}),
    // Bash only runs inside the OS sandbox, which confines writes to cwd and the allowed folders; without a sandbox it is not auto-approved
    ...(sandboxed
      ? {
          sandbox: {
            enabled: true,
            autoAllowBashIfSandboxed: true,
            allowUnsandboxedCommands: false,
            ...(folders.length ? { filesystem: { allowWrite: folders } } : {}),
            // the browser socket and Finder are outside the sandbox; the commands still pass the Bash rules above
            ...(excluded.length ? { excludedCommands: excluded } : {}),
          },
        }
      : {}),
    ...(!input.defaultModel && (input.model ?? e.claudeModel) ? { model: input.model ?? e.claudeModel } : {}),
    // the thinking level is for chat; a background job stays cheap
    ...(!input.bare && e.claudeEffort ? { effort: e.claudeEffort } : {}),
    ...(input.sessionId ? { resume: input.sessionId } : {}),
  };
}

export type ClaudeQuery = (args: { prompt: string; options?: SdkOptions }) => AsyncIterable<unknown>;

export class ClaudeAdapter implements EngineAdapter {
  readonly name = 'claude-code' as const;
  readonly supportsResume = true;

  constructor(
    private readonly getConfig: () => RuntimeConfig,
    private readonly queryImpl: ClaudeQuery = sdkQuery,
  ) {}

  async detect(): Promise<EngineInfo> {
    const c = this.getConfig();
    const path = await resolveBinary(c.engines.claudePath, 'claude');
    if (!path) return { engine: this.name, installed: false, available: false, reason: 'not_installed' };
    const version = await probeVersion(path);
    const hasKey = Boolean(c.engines.anthropicApiKey);
    return { engine: this.name, installed: true, available: hasKey, path, version, ...(hasKey ? {} : { reason: 'missing_api_key' as const }) };
  }

  async run(input: AdapterInput, sink: AdapterSink): Promise<AdapterResult> {
    const c = this.getConfig();
    const path = await resolveBinary(c.engines.claudePath, 'claude');
    if (!path) throw new EngineError(rt(input.lang, 'claudeMissing'), 'unavailable');
    if (!c.engines.anthropicApiKey) throw new EngineError(rt(input.lang, 'anthropicKeyMissing'), 'auth');
    if (input.signal.aborted) throw new EngineError(rt(input.lang, 'aborted'), 'aborted');

    const parser = new ClaudeStreamParser(sink, input.lang);
    const ac = new AbortController();
    let stoppedBy: 'abort' | 'timeout' | null = null;
    const onAbort = () => {
      stoppedBy ??= 'abort';
      ac.abort();
    };
    input.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      stoppedBy ??= 'timeout';
      ac.abort();
    }, c.engines.runTimeoutMs);
    try {
      // SDK messages have the same shape as the CLI's stream-json lines
      for await (const m of this.queryImpl({ prompt: input.prompt, options: claudeQueryOptions(c, input, path, ac) })) {
        parser.feed(JSON.stringify(m));
      }
    } catch (e) {
      if (stoppedBy === 'abort') throw new EngineError(rt(input.lang, 'aborted'), 'aborted');
      if (stoppedBy === 'timeout') throw new EngineError(rt(input.lang, 'timedOut'), 'timeout');
      throw failure(parser.error ?? (e instanceof Error ? e.message : String(e)), input);
    } finally {
      clearTimeout(timer);
      input.signal.removeEventListener('abort', onAbort);
    }
    if (stoppedBy === 'abort') throw new EngineError(rt(input.lang, 'aborted'), 'aborted');
    if (stoppedBy === 'timeout') throw new EngineError(rt(input.lang, 'timedOut'), 'timeout');
    if (parser.error) throw failure(parser.error, input);
    if (!parser.sawResult) throw failure(rt(input.lang, 'claudeNoResult'), input);
    return { sessionId: parser.sessionId, finalText: parser.finalText, usage: parser.usage, ...(parser.costUsd !== undefined ? { costUsd: parser.costUsd } : {}), ...(parser.contextTokens !== undefined ? { contextTokens: parser.contextTokens } : {}) };
  }
}

function failure(message: string, input: AdapterInput): EngineError {
  if (input.sessionId && /no conversation found|session.*not found|could not find session/i.test(message)) {
    return new EngineError(message, 'resume_failed');
  }
  if (isModelUnavailable(message)) return new EngineError(message, 'model_unavailable');
  if (/invalid api key|authentication|401|x-api-key/i.test(message)) return new EngineError(message, 'auth');
  return new EngineError(message, 'failed');
}

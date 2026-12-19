import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { resolveStateDir, type RuntimeConfig } from '../config.js';
import { childEnv, probeVersion, resolveBinary, runProcess } from './process.js';
import {
  clip,
  EngineError,
  isModelUnavailable,
  type AdapterInput,
  type AdapterResult,
  type AdapterSink,
  type EngineAdapter,
  type EngineInfo,
} from './types.js';
import { rt } from '../i18n.js';
import { linkCodexSkills, tomlStr, writeCodexConfig } from './codexConfig.js';
import type { Language } from '@tarry/shared';
import { nullLogger, type Logger } from '../log.js';

type J = Record<string, any>;

function mcpResultText(r: J | null | undefined): string {
  if (!r) return '';
  const parts = Array.isArray(r.content) ? (r.content as J[]).map((c) => (c?.type === 'text' ? String(c.text ?? '') : `[${c?.type ?? 'content'}]`)) : [];
  if (parts.length) return parts.join('\n');
  return r.structured_content != null ? JSON.stringify(r.structured_content) : '';
}

/** Maps `codex exec --json` JSONL events to AG-UI calls. Codex reports whole items, not token deltas. */
export class CodexStreamParser {
  sessionId?: string;
  usage?: unknown;
  /** From `turn.failed` (fatal). */
  error?: string;
  /** Last stream-level `error` event (often a transient "Reconnecting…" notice). */
  lastNotice?: string;
  sawTurnCompleted = false;
  finalText = '';

  private readonly started = new Set<string>();

  constructor(private readonly sink: AdapterSink, private readonly lang?: Language) {}

  feed(line: string): void {
    let o: J;
    try {
      o = JSON.parse(line) as J;
    } catch {
      return;
    }
    switch (o.type) {
      case 'thread.started':
        if (typeof o.thread_id === 'string') this.sessionId = o.thread_id;
        return;
      case 'turn.completed':
        this.sawTurnCompleted = true;
        this.usage = o.usage;
        return;
      case 'turn.failed':
        this.error = String(o.error?.message ?? 'turn failed');
        return;
      case 'error':
        this.lastNotice = String(o.message ?? 'error');
        return;
      case 'item.started':
        this.onItemStarted(o.item as J);
        return;
      case 'item.completed':
        this.onItemCompleted(o.item as J);
        return;
      default:
        return; // turn.started, item.updated
    }
  }

  private toolName(item: J): string {
    switch (item.type) {
      case 'command_execution':
        return 'shell';
      case 'mcp_tool_call':
        return String(item.tool ?? 'mcp');
      case 'web_search':
        return 'web_search';
      case 'file_change':
        return 'file_change';
      default:
        return String(item.type);
    }
  }

  private toolArgsOf(item: J): unknown {
    switch (item.type) {
      case 'command_execution':
        return { command: item.command };
      case 'mcp_tool_call':
        return item.arguments ?? {};
      case 'web_search':
        return { query: item.query };
      case 'file_change':
        return { changes: item.changes ?? [] };
      default:
        return {};
    }
  }

  private onItemStarted(item: J | undefined): void {
    if (!item || typeof item.id !== 'string') return;
    if (item.type === 'command_execution' || item.type === 'mcp_tool_call' || item.type === 'web_search') {
      this.started.add(item.id);
      this.sink.toolStart(item.id, this.toolName(item));
      this.sink.toolArgs(item.id, JSON.stringify(this.toolArgsOf(item)));
      this.sink.toolEnd(item.id);
    }
  }

  private onItemCompleted(item: J | undefined): void {
    if (!item) return;
    switch (item.type) {
      case 'agent_message':
        if (typeof item.text === 'string' && item.text) {
          this.finalText = item.text;
          this.sink.appendText(item.text);
        }
        return;
      case 'command_execution': {
        const id = String(item.id);
        this.ensureStarted(item);
        const out = clip(String(item.aggregated_output ?? ''), undefined, this.lang);
        const code = item.exit_code;
        this.sink.toolResult(id, code != null && code !== 0 ? `exit ${code}\n${out}` : out);
        return;
      }
      case 'mcp_tool_call': {
        const id = String(item.id);
        this.ensureStarted(item);
        const text = item.error ? rt(this.lang, 'toolError', { text: String(item.error.message ?? '') }) : mcpResultText(item.result as J);
        this.sink.toolResult(id, clip(text, undefined, this.lang));
        return;
      }
      case 'web_search': {
        const id = String(item.id);
        this.ensureStarted(item);
        this.sink.toolResult(id, rt(this.lang, 'searchDone'));
        return;
      }
      case 'file_change': {
        const changes = (item.changes ?? []) as J[];
        const summary = changes.map((c) => `${c.kind ?? 'update'} ${c.path}`).join('\n');
        this.sink.toolCall(String(item.id), 'file_change', { changes }, item.status === 'failed' ? rt(this.lang, 'failedPrefix', { summary }) : summary);
        return;
      }
      default:
        return; // reasoning, todo_list, collab_tool_call, error items
    }
  }

  private ensureStarted(item: J): void {
    const id = String(item.id);
    if (this.started.has(id)) return;
    this.started.add(id);
    this.sink.toolStart(id, this.toolName(item));
    this.sink.toolArgs(id, JSON.stringify(this.toolArgsOf(item)));
    this.sink.toolEnd(id);
  }
}

export function codexArgs(config: RuntimeConfig, input: AdapterInput): string[] {
  const e = config.engines;
  const sandbox = e.allowWrites ? e.codexSandbox : 'read-only';
  // Codex takes images as flags; text and PDF files are read from the path named in the prompt. A comma would
  // split one path into two values, so such a file is left to the prompt too.
  const images = (input.attachments ?? []).filter((a) => a.kind === 'image' && !a.path.includes(',')).map((a) => a.path);
  // `exec --image` takes a variable number of values, so a flag always follows it (never the `-` prompt marker)
  const args = ['exec', '--json', ...(images.length && !input.sessionId ? ['--image', images.join(',')] : []), '--skip-git-repo-check', '-c', `sandbox_mode=${tomlStr(sandbox)}`, '-c', 'approval_policy="never"'];
  if (sandbox === 'workspace-write' && input.folders?.length) args.push('-c', `sandbox_workspace_write.writable_roots=[${input.folders.map(tomlStr).join(', ')}]`);
  if (input.mcp) {
    args.push(
      '-c',
      `mcp_servers.tarry.url=${tomlStr(input.mcp.url)}`,
      '-c',
      'mcp_servers.tarry.bearer_token_env_var="TARRY_MCP_TOKEN"',
      '-c',
      'mcp_servers.tarry.tool_timeout_sec=900',
      '-c',
      'mcp_servers.tarry.startup_timeout_sec=20',
    );
  }
  // Order matters: an explicit default beats a per-run model, which beats the configured chat model
  const model = input.defaultModel ? undefined : (input.model ?? e.codexModel);
  if (model) args.push('-m', model);
  if (e.codexEffort && !input.bare) args.push('-c', `model_reasoning_effort=${tomlStr(e.codexEffort)}`);
  if (input.sessionId) {
    args.push('resume', input.sessionId);
    // `resume --image` takes one (comma-delimited) value, so the `-` after it is safe
    if (images.length) args.push('--image', images.join(','));
  }
  args.push('-'); // prompt from stdin
  return args;
}

/** Isolated CODEX_HOME under the runtime state dir (sessions for `resume` live here too). */
export async function codexHome(config: RuntimeConfig): Promise<string> {
  const dir = join(resolveStateDir(config), 'codex-home');
  await mkdir(dir, { recursive: true });
  return dir;
}

export class CodexAdapter implements EngineAdapter {
  readonly name = 'codex' as const;
  readonly supportsResume = true;

  constructor(
    private readonly getConfig: () => RuntimeConfig,
    private readonly log: Logger = nullLogger,
  ) {}

  async detect(): Promise<EngineInfo> {
    const c = this.getConfig();
    const path = await resolveBinary(c.engines.codexPath, 'codex');
    if (!path) return { engine: this.name, installed: false, available: false, reason: 'not_installed' };
    const version = await probeVersion(path);
    const hasKey = Boolean(c.engines.openaiApiKey);
    return { engine: this.name, installed: true, available: hasKey, path, version, ...(hasKey ? {} : { reason: 'missing_api_key' as const }) };
  }

  async run(input: AdapterInput, sink: AdapterSink): Promise<AdapterResult> {
    const c = this.getConfig();
    const path = await resolveBinary(c.engines.codexPath, 'codex');
    if (!path) throw new EngineError(rt(input.lang, 'codexMissing'), 'unavailable');
    if (!c.engines.openaiApiKey) throw new EngineError(rt(input.lang, 'openaiKeyMissing'), 'auth');

    // Codex has no system-prompt flag: instructions travel with the prompt.
    const stdin = input.systemPrompt ? `<instructions>\n${input.systemPrompt}\n</instructions>\n\n${input.prompt}` : input.prompt;
    const parser = new CodexStreamParser(sink, input.lang);
    const home = await codexHome(c);
    const caps = input.capabilities;
    await writeCodexConfig(home, caps?.mcpServers ?? {}, this.log);
    await linkCodexSkills(home, caps?.skills ?? [], this.log);
    const basePath = process.env.PATH ?? '';
    const res = await runProcess({
      cmd: path,
      args: codexArgs(c, input),
      cwd: input.cwd,
      env: childEnv({
        OPENAI_API_KEY: c.engines.openaiApiKey,
        CODEX_API_KEY: c.engines.openaiApiKey,
        TARRY_MCP_TOKEN: input.mcp?.token,
        // Tarry's own Codex home: the user's ~/.codex (plugins, hooks, MCP servers, AGENTS.md) stays out
        // of Tarry runs; auth is the API key above, memory is Tarry's ai-memory.
        CODEX_HOME: home,
        PATH: (caps?.egoBrowser || caps?.asideInstalled) && c.engines.allowWrites ? [basePath, join(homedir(), '.local', 'bin')].filter(Boolean).join(delimiter) : undefined,
      }),
      stdin,
      signal: input.signal,
      timeoutMs: c.engines.runTimeoutMs,
      onLine: (l) => parser.feed(l),
      lang: input.lang,
    });
    if (parser.error) throw classify(parser.error, input);
    if (!parser.sawTurnCompleted) {
      throw classify(parser.lastNotice || res.stderrTail || rt(input.lang, 'codexNoResult', { code: String(res.code) }), input);
    }
    return { sessionId: parser.sessionId, finalText: parser.finalText, usage: parser.usage };
  }
}

export function classify(message: string, input: AdapterInput): EngineError {
  // First: an API 404 for a missing model also says "not found", and must not drop the session
  if (isModelUnavailable(message)) return new EngineError(message, 'model_unavailable');
  if (input.sessionId && /no (recorded )?(session|conversation|rollout)|not found/i.test(message)) {
    return new EngineError(message, 'resume_failed');
  }
  if (/invalid api key|incorrect api key|unauthorized|401/i.test(message)) return new EngineError(message, 'auth');
  return new EngineError(message, 'failed');
}

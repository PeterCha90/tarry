import type { RuntimeConfig } from '../config.js';
import { childEnv, probeVersion, resolveBinary, runProcess } from './process.js';
import {
  clip,
  displayToolName,
  EngineError,
  type AdapterInput,
  type AdapterResult,
  type AdapterSink,
  type EngineAdapter,
  type EngineInfo,
} from './types.js';

type J = Record<string, any>;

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
  error?: string;
  sawResult = false;

  private readonly streamedMessages = new Set<string>();
  private readonly started = new Set<string>();
  private readonly blocks = new Map<number, { type: string; id?: string }>();
  private textStreamed = false;

  constructor(private readonly sink: AdapterSink) {}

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
    const streamed = typeof msg?.id === 'string' && this.streamedMessages.has(msg.id);
    for (const b of (msg?.content ?? []) as J[]) {
      if (b.type === 'text' && !streamed && typeof b.text === 'string') {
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
        const text = clip(toolResultText(b.content));
        this.sink.toolResult(b.tool_use_id, b.is_error ? `오류: ${text}` : text);
      }
    }
  }

  private onResult(o: J): void {
    this.sawResult = true;
    if (typeof o.session_id === 'string') this.sessionId = o.session_id;
    this.usage = o.usage;
    if (typeof o.result === 'string') this.finalText = o.result;
    if (o.is_error || (typeof o.subtype === 'string' && o.subtype !== 'success')) {
      this.error = (typeof o.result === 'string' && o.result) || String(o.subtype ?? 'error');
    } else if (!this.textStreamed && this.finalText) {
      this.textStreamed = true;
      this.sink.appendText(this.finalText);
    }
  }
}

export function claudeArgs(config: RuntimeConfig, input: AdapterInput): string[] {
  const e = config.engines;
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
  if (input.mcp) {
    args.push(
      '--mcp-config',
      JSON.stringify({
        mcpServers: { tarry: { type: 'http', url: input.mcp.url, headers: { Authorization: `Bearer ${input.mcp.token}` } } },
      }),
    );
  }
  const allowed = [...e.claudeAllowedTools, ...(input.mcp ? ['mcp__tarry'] : [])];
  if (allowed.length) args.push('--allowedTools', ...allowed);
  if (e.claudePermissionMode) args.push('--permission-mode', e.claudePermissionMode);
  if (e.claudeModel) args.push('--model', e.claudeModel);
  if (input.systemPrompt) args.push('--append-system-prompt', input.systemPrompt);
  if (input.sessionId) args.push('--resume', input.sessionId);
  return args;
}

export class ClaudeAdapter implements EngineAdapter {
  readonly name = 'claude-code' as const;
  readonly supportsResume = true;

  constructor(private readonly getConfig: () => RuntimeConfig) {}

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
    if (!path) throw new EngineError('Claude Code가 설치돼 있지 않아요', 'unavailable');
    if (!c.engines.anthropicApiKey) throw new EngineError('Anthropic API 키가 설정되지 않았어요', 'auth');

    const parser = new ClaudeStreamParser(sink);
    const res = await runProcess({
      cmd: path,
      args: claudeArgs(c, input),
      cwd: input.cwd,
      env: childEnv({ ANTHROPIC_API_KEY: c.engines.anthropicApiKey }),
      stdin: input.prompt,
      signal: input.signal,
      timeoutMs: c.engines.runTimeoutMs,
      onLine: (l) => parser.feed(l),
    });
    if (parser.error) throw failure(parser.error, input);
    if (!parser.sawResult) {
      throw failure(res.stderrTail || `Claude Code가 결과 없이 종료됐어요 (code ${res.code})`, input);
    }
    return { sessionId: parser.sessionId, finalText: parser.finalText, usage: parser.usage };
  }
}

function failure(message: string, input: AdapterInput): EngineError {
  if (input.sessionId && /no conversation found|session.*not found|could not find session/i.test(message)) {
    return new EngineError(message, 'resume_failed');
  }
  if (/invalid api key|authentication|401|x-api-key/i.test(message)) return new EngineError(message, 'auth');
  return new EngineError(message, 'failed');
}

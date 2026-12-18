import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { LocalAttachment } from '../attachments.js';
import type { RuntimeConfig } from '../config.js';
import { callTool, TOOL_DEFS, toolJsonSchema } from '../tools/handlers.js';
import {
  clip,
  EngineError,
  type AdapterInput,
  type AdapterResult,
  type AdapterSink,
  type EngineAdapter,
  type EngineInfo,
} from './types.js';
import { rt } from '../i18n.js';
import { nullLogger, type Logger } from '../log.js';
import { connectOllamaMcp, type OllamaMcpBridge } from './ollamaMcp.js';
import type { Language } from '@tarry/shared';

const MAX_TOOL_ROUNDS = 8;

interface OllamaToolCall {
  function: { name: string; arguments: Record<string, unknown> | string };
}
interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: OllamaToolCall[];
  tool_name?: string;
}
interface OllamaChunk {
  model?: string;
  message?: { role: string; content?: string; thinking?: string; tool_calls?: OllamaToolCall[] };
  done?: boolean;
  done_reason?: string;
  error?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

export function ollamaToolDefs() {
  return TOOL_DEFS.map((t) => ({
    type: 'function' as const,
    function: { name: t.name, description: t.description, parameters: toolJsonSchema(t) },
  }));
}

/** Decode an NDJSON byte stream into parsed objects. Exported for tests. */
export async function* ndjson<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const dec = new TextDecoder();
  let buf = '';
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) yield JSON.parse(line) as T;
      }
    }
    const rest = (buf + dec.decode()).trim();
    if (rest) yield JSON.parse(rest) as T;
  } finally {
    reader.releaseLock();
  }
}

export class OllamaAdapter implements EngineAdapter {
  readonly name = 'ollama' as const;
  readonly supportsResume = false;

  constructor(
    private readonly getConfig: () => RuntimeConfig,
    private readonly log: Logger = nullLogger,
  ) {}

  private url(path: string): string {
    return new URL(path, this.getConfig().engines.ollamaUrl).toString();
  }

  async detect(): Promise<EngineInfo> {
    try {
      const res = await fetch(this.url('/api/tags'), { signal: AbortSignal.timeout(1500) });
      if (!res.ok) return { engine: this.name, installed: true, available: false, reason: 'unreachable' };
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      const models = (data.models ?? []).map((m) => m.name);
      let version: string | undefined;
      try {
        const v = await fetch(this.url('/api/version'), { signal: AbortSignal.timeout(1500) });
        if (v.ok) version = ((await v.json()) as { version?: string }).version;
      } catch {
        /* optional */
      }
      return { engine: this.name, installed: true, available: models.length > 0, models, version, ...(models.length ? {} : { reason: 'unreachable' as const }) };
    } catch {
      return { engine: this.name, installed: false, available: false, reason: 'not_installed' };
    }
  }

  private async pickModel(lang?: Language): Promise<string> {
    const c = this.getConfig();
    if (c.engines.ollamaModel) return c.engines.ollamaModel;
    const info = await this.detect();
    const m = info.models?.[0];
    if (!m) throw new EngineError(rt(lang, 'ollamaNoModel'), 'unavailable');
    return m;
  }

  async run(input: AdapterInput, sink: AdapterSink): Promise<AdapterResult> {
    const model = await this.pickModel(input.lang);
    const servers = input.capabilities?.mcpServers ?? {};
    // the bridge owns child processes: it is closed on every way out of the run
    const bridge = input.tools && !input.signal.aborted && Object.keys(servers).length > 0 ? await connectOllamaMcp(servers, { log: this.log, signal: input.signal }) : null;
    try {
      return await this.runLoop(model, input, sink, bridge);
    } finally {
      await bridge?.close();
    }
  }

  private async runLoop(model: string, input: AdapterInput, sink: AdapterSink, bridge: OllamaMcpBridge | null): Promise<AdapterResult> {
    const messages: OllamaMessage[] = [
      { role: 'system', content: input.systemPrompt },
      ...(input.history ?? []).map((h) => ({ role: h.role, content: h.content }) as OllamaMessage),
      { role: 'user', content: input.prompt + (await ollamaAttachmentText(input.attachments ?? [], input.lang)) },
    ];
    let useTools = Boolean(input.tools);
    // the user's thinking switch is for chat; a model that cannot think answers without it
    let think = input.bare ? undefined : this.getConfig().engines.ollamaThink;
    let usage: unknown;
    let finalText = '';

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let turn: { text: string; calls: OllamaToolCall[]; usage?: unknown };
      try {
        turn = await this.chat(model, messages, useTools ? [...ollamaToolDefs(), ...(bridge?.defs ?? [])] : null, input, sink, think);
      } catch (e) {
        if (think !== undefined && e instanceof EngineError && /does not support thinking/i.test(e.message)) {
          think = undefined;
          continue;
        }
        if (useTools && e instanceof EngineError && /does not support tools/i.test(e.message)) {
          useTools = false; // text-only model: still answers, just without tools
          continue;
        }
        throw e;
      }
      usage = turn.usage;
      finalText += turn.text;
      if (turn.calls.length === 0 || !input.tools) break;

      messages.push({ role: 'assistant', content: turn.text, tool_calls: turn.calls });
      for (const call of turn.calls) {
        const id = `ollama-${randomUUID()}`;
        const name = call.function.name;
        const args = typeof call.function.arguments === 'string' ? safeParse(call.function.arguments) : call.function.arguments;
        sink.toolStart(id, name);
        sink.toolArgs(id, JSON.stringify(args ?? {}));
        sink.toolEnd(id);
        if (bridge?.has(name)) {
          const text = await bridge.call(name, args, input.signal);
          sink.toolResult(id, clip(text, undefined, input.lang));
          messages.push({ role: 'tool', tool_name: name, content: text });
          continue;
        }
        const r = await callTool(input.tools, name, args);
        sink.toolResult(id, clip(r.text, undefined, input.lang));
        messages.push({ role: 'tool', tool_name: name, content: r.isError ? `오류: ${r.text}` : r.text });
      }
      if (round === MAX_TOOL_ROUNDS - 1) throw new EngineError(rt(input.lang, 'toolLoopTooLong'), 'failed');
    }
    return { finalText, usage };
  }

  private async chat(
    model: string,
    messages: OllamaMessage[],
    tools: ReturnType<typeof ollamaToolDefs> | OllamaMcpBridge['defs'] | null,
    input: AdapterInput,
    sink: AdapterSink,
    think?: boolean,
  ): Promise<{ text: string; calls: OllamaToolCall[]; usage?: unknown }> {
    const c = this.getConfig();
    let res: Response;
    try {
      res = await fetch(this.url('/api/chat'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: true, ...(tools ? { tools } : {}), ...(think !== undefined ? { think } : {}) }),
        signal: AbortSignal.any([input.signal, AbortSignal.timeout(c.engines.runTimeoutMs)]),
      });
    } catch (e) {
      if (input.signal.aborted) throw new EngineError(rt(input.lang, 'aborted'), 'aborted');
      throw new EngineError(rt(input.lang, 'ollamaConnect', { error: (e as Error).message }), 'unavailable');
    }
    if (!res.ok || !res.body) {
      const body = await res.text().catch(() => '');
      throw new EngineError(rt(input.lang, 'ollamaHttp', { status: res.status, body: body.slice(0, 300) }), res.status === 404 ? 'unavailable' : 'failed');
    }
    let text = '';
    const calls: OllamaToolCall[] = [];
    let usage: unknown;
    try {
      for await (const chunk of ndjson<OllamaChunk>(res.body)) {
        if (chunk.error) throw new EngineError(chunk.error, 'failed');
        const m = chunk.message;
        if (m?.content) {
          text += m.content;
          sink.appendText(m.content);
        }
        if (m?.tool_calls) calls.push(...m.tool_calls);
        if (chunk.done) usage = { prompt_tokens: chunk.prompt_eval_count, completion_tokens: chunk.eval_count, done_reason: chunk.done_reason };
      }
    } catch (e) {
      if (e instanceof EngineError) throw e;
      if (input.signal.aborted) throw new EngineError(rt(input.lang, 'aborted'), 'aborted');
      throw new EngineError(rt(input.lang, 'ollamaRead', { error: (e as Error).message }), 'failed');
    }
    return { text, calls, usage };
  }
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

const OLLAMA_TEXT_MAX_BYTES = 200 * 1024;
const OLLAMA_TEXT_MAX_CHARS = 60_000;

/**
 * Ollama has no file tools here, so small text attachments travel inside the prompt. Everything else is named in
 * the attachments block; this adds the line that stops the model from guessing at what it cannot open.
 */
export async function ollamaAttachmentText(attachments: LocalAttachment[], lang?: Language): Promise<string> {
  if (attachments.length === 0) return '';
  const en = lang === 'en';
  const parts: string[] = [];
  const unread: string[] = [];
  for (const a of attachments) {
    let text: string | null = null;
    if (a.kind === 'text' && a.size <= OLLAMA_TEXT_MAX_BYTES) {
      try {
        text = await readFile(a.path, 'utf8');
      } catch {
        text = null;
      }
    }
    if (text === null) {
      unread.push(a.name.replace(/[\r\n<>]+/g, ' ').trim());
      continue;
    }
    const clipped = text.length > OLLAMA_TEXT_MAX_CHARS;
    const note = clipped ? (en ? `\n[clipped: showing the first ${OLLAMA_TEXT_MAX_CHARS} of ${text.length} characters]` : `\n[잘림: ${text.length}자 중 앞의 ${OLLAMA_TEXT_MAX_CHARS}자만 보여 줍니다]`) : '';
    const name = a.name.replace(/[\r\n"<>]+/g, ' ').trim();
    parts.push(`<tarry_attachment_content name="${name}">\n${clipped ? text.slice(0, OLLAMA_TEXT_MAX_CHARS) : text}${note}\n</tarry_attachment_content>`);
  }
  if (unread.length > 0) {
    parts.push(
      en
        ? `You cannot open these attached files: ${unread.join(', ')}. Say so to the user instead of guessing what they contain.`
        : `다음 첨부 파일은 열 수 없습니다: ${unread.join(', ')}. 내용을 추측하지 말고 열 수 없다고 사용자에게 알려 주세요.`,
    );
  }
  return `\n\n${parts.join('\n\n')}`;
}

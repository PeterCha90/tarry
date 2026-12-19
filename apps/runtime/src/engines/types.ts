import type { Engine, Language, ModelSlot } from '@tarry/shared';
import type { LocalAttachment } from '../attachments.js';
import { rt } from '../i18n.js';
import type { RunCapabilities } from '../catalog/active.js';
import type { ToolContext } from '../tools/types.js';

/** What adapters need from the run's event producer (see RunEmitter). */
export interface AdapterSink {
  appendText(delta: string): void;
  toolStart(toolCallId: string, name: string): void;
  toolArgs(toolCallId: string, delta: string): void;
  toolEnd(toolCallId: string): void;
  toolResult(toolCallId: string, content: string): void;
  toolCall(toolCallId: string, name: string, args: unknown, result?: string): void;
}

export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface McpEndpoint {
  url: string;
  token: string;
}

export interface AdapterInput {
  /** The user turn, already wrapped with memory / handoff context. */
  prompt: string;
  systemPrompt: string;
  cwd: string;
  /** Other folders the user allowed (real paths): readable, and writable when writes are on. */
  folders?: string[];
  /** Engine session to continue (claude --resume / codex resume). */
  sessionId?: string | null;
  /** Recent messages: used by Ollama (stateless) and when a session cannot be resumed. */
  history?: HistoryMessage[];
  /** MCP endpoint for engines that speak MCP; null for tool-less one-shot calls. */
  mcp: McpEndpoint | null;
  /** In-process tools for engines without MCP (Ollama). */
  tools: ToolContext | null;
  signal: AbortSignal;
  /** Language of text shown to the user (errors, summaries). Default Korean. */
  lang?: Language;
  capabilities?: RunCapabilities;
  /** Files the user attached to this message (local plain copies). */
  attachments?: LocalAttachment[];
  /** Model for this run only, in place of the configured one. */
  model?: string;
  /** Use the engine's own default model: ignores the configured model and `model`. */
  defaultModel?: boolean;
  /** A plain completion: no built-in tools, and `systemPrompt` is the whole system prompt. */
  bare?: boolean;
}

export interface AdapterResult {
  sessionId?: string;
  /** Final answer text as reported by the engine (used when nothing was streamed). */
  finalText?: string;
  usage?: unknown;
  /** The engine's own cost estimate in USD. Claude: the session's running total, not this run alone. */
  costUsd?: number;
  /** Size of the context the last model call was given, when the engine reports it. */
  contextTokens?: number;
  /** Set only when the chosen model was gone and the run was repeated on the engine's default model. */
  modelFallback?: { model: string; slot: ModelSlot; /** First time this engine and model pair is reported in this runtime. */ first: boolean };
}

export class EngineError extends Error {
  constructor(
    message: string,
    readonly code: 'unavailable' | 'auth' | 'failed' | 'aborted' | 'resume_failed' | 'timeout' | 'model_unavailable' = 'failed',
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

/** True when an engine error message says the requested model does not exist or is not usable for this account. */
export function isModelUnavailable(message: string): boolean {
  // Codex only warns when it has no metadata for a model; the model still runs
  if (/model metadata/i.test(message)) return false;
  return (
    /issue with the selected model/i.test(message) ||
    /model\b.{0,80}\b(is )?not supported/i.test(message) ||
    /model\b.{0,80}\b(does not exist|do not have access|not found|deprecated|decommissioned)/i.test(message) ||
    /unknown model/i.test(message)
  );
}

export interface EngineInfo {
  engine: Engine;
  /** Installed (or reachable) AND usable (API key present). */
  available: boolean;
  installed: boolean;
  version?: string;
  path?: string;
  models?: string[];
  reason?: 'not_installed' | 'missing_api_key' | 'unreachable';
}

export interface EngineAdapter {
  readonly name: Engine;
  /** True when the engine can continue a previous session by id. */
  readonly supportsResume: boolean;
  detect(): Promise<EngineInfo>;
  run(input: AdapterInput, sink: AdapterSink): Promise<AdapterResult>;
}

/** Cut long tool output before it is streamed (the full text stays with the engine). */
export function clip(text: string, max = 16_000, lang?: Language): string {
  return text.length > max ? `${text.slice(0, max)}${rt(lang, 'clipped', { n: text.length - max })}` : text;
}

export const TARRY_TOOL_PREFIX = 'mcp__tarry__';
/** `mcp__tarry__create_todo` -> `create_todo` for display. */
export function displayToolName(name: string): string {
  return name.startsWith(TARRY_TOOL_PREFIX) ? name.slice(TARRY_TOOL_PREFIX.length) : name;
}

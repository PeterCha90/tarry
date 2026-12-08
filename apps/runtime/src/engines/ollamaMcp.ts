import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { McpServerSpec } from '@tarry/shared';
import { classifyMcpFailure, mcpTransport } from '../catalog/mcpClient.js';
import { nullLogger, type Logger } from '../log.js';

export interface OllamaMcpBridge {
  /** Ollama function-tool definitions for every tool of every connected server. */
  defs: Array<{ type: 'function'; function: { name: string; description: string; parameters: unknown } }>;
  has(name: string): boolean;
  /** Returns the tool's text. A tool error comes back as text starting with `Error:`; it never throws. */
  call(name: string, args: unknown, signal?: AbortSignal): Promise<string>;
  /** Servers that could not be reached, for the log. */
  failed: Array<{ name: string; reason: string }>;
  close(): Promise<void>;
}

const RESERVED = 'tarry';
const MAX_NAME = 64;
const MAX_TEXT = 20_000;
const DEFAULT_TIMEOUT_MS = 5000;
const CALL_TIMEOUT_MS = 30_000;
/** Small local models have small contexts: every definition costs tokens on every request. */
const MAX_TOOLS = 40;
const MAX_DESCRIPTION = 200;
const MAX_SCHEMA_CHARS = 4000;
const MAX_PAGES = 10;

interface Connected {
  client: Client;
  tools: Array<{ name: string; description?: string; inputSchema: unknown }>;
}

/**
 * Anything that is not a tool's own result is reduced to a fixed text: SDK and transport messages can quote
 * the URL, headers, command line or a remote error body, none of which may reach the model or the log.
 */
function failureText(e: unknown, signal?: AbortSignal, timedOut?: AbortSignal): string {
  if (signal?.aborted) return 'cancelled';
  if (e instanceof Error && e.message === 'connect timeout') return 'timed out';
  if (timedOut?.aborted) return 'timed out';
  const f = classifyMcpFailure(e);
  switch (f.kind) {
    case 'timeout':
      return 'timed out';
    case 'exited':
      return 'connection lost';
    case 'http':
      return `HTTP ${f.status}`;
    default:
      return 'failed';
  }
}

/** Connect-time reasons add the cases that only exist while spawning. */
function reasonFor(e: unknown, signal?: AbortSignal): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === 'ENOENT') return 'command not found';
  if (code === 'EACCES') return 'command not executable';
  const t = failureText(e, signal);
  return t === 'failed' ? 'connection failed' : t;
}

async function listAll(client: Client, timeoutMs: number, signal?: AbortSignal): Promise<Connected> {
  const tools: Connected['tools'] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await client.listTools(cursor ? { cursor } : undefined, { timeout: timeoutMs, signal });
    tools.push(...r.tools);
    cursor = r.nextCursor;
    // one server can never use more than the whole run's budget
    if (!cursor || tools.length >= MAX_TOOLS) break;
  }
  return { client, tools };
}

async function connectOne(spec: McpServerSpec, timeoutMs: number, signal?: AbortSignal): Promise<Connected> {
  const client = new Client({ name: 'tarry', version: '1.0.0' }, { capabilities: {} });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new Error('connect timeout')), timeoutMs);
  });
  try {
    const work = (async () => {
      await client.connect(mcpTransport(spec), { timeout: timeoutMs, signal });
      return listAll(client, timeoutMs, signal);
    })();
    work.catch(() => {}); // a late rejection after the timeout won the race must not go unhandled
    return await Promise.race([work, timeout]);
  } catch (e) {
    await client.close().catch(() => {});
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function textOf(result: unknown): string {
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c: { type?: string; text?: string }) => (c.type === 'text' && typeof c.text === 'string' ? c.text : `[${c.type ?? 'unknown'} content]`))
    .join('\n');
}

function clipText(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n[output cut at ${MAX_TEXT} characters]` : text;
}

function clipDescription(text: string): string {
  const points = Array.from(text); // code points, so the cut never leaves half a surrogate pair
  return points.length > MAX_DESCRIPTION ? points.slice(0, MAX_DESCRIPTION).join('') : text;
}

const UNSAFE_NAME_CHAR = /[^a-zA-Z0-9_-]/g;

/**
 * Distinct, at most 64 characters, and only [a-zA-Z0-9_-] (what function-calling APIs accept): a cut or
 * reduced name gets a hash of its original identity so two tools never share one.
 */
export function exposedName(server: string, tool: string, taken: Set<string>): string | null {
  const safeTool = tool.replace(UNSAFE_NAME_CHAR, '_');
  const full = `mcp__${server}__${safeTool}`;
  if (safeTool === tool && full.length <= MAX_NAME && !taken.has(full)) return full;
  const hash = createHash('sha256').update(`${server}\0${tool}`).digest('hex').slice(0, 8);
  const cut = `${full.slice(0, MAX_NAME - 9)}_${hash}`;
  return taken.has(cut) ? null : cut;
}

export async function connectOllamaMcp(
  servers: Record<string, McpServerSpec>,
  o: { timeoutMs?: number; log?: Logger; signal?: AbortSignal } = {},
): Promise<OllamaMcpBridge> {
  const log = o.log ?? nullLogger;
  const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const entries = o.signal?.aborted ? [] : Object.entries(servers).filter(([name]) => name !== RESERVED);

  const results = await Promise.all(
    entries.map(async ([name, spec]) => {
      try {
        return { name, ok: await connectOne(spec, timeoutMs, o.signal) };
      } catch (e) {
        return { name, err: reasonFor(e, o.signal) };
      }
    }),
  );

  const defs: OllamaMcpBridge['defs'] = [];
  const failed: OllamaMcpBridge['failed'] = [];
  const routes = new Map<string, { client: Client; tool: string }>();
  const clients: Client[] = [];
  const omitted: Record<string, number> = {};

  // registry order decides who gets the shared budget
  for (const r of results) {
    if (!r.ok) {
      failed.push({ name: r.name, reason: r.err });
      log.warn('MCP server not reachable', { server: r.name, reason: r.err });
      continue;
    }
    clients.push(r.ok.client);
    for (const t of r.ok.tools) {
      if (JSON.stringify(t.inputSchema).length > MAX_SCHEMA_CHARS) {
        log.warn('MCP tool dropped: schema too large', { server: r.name, tool: t.name });
        continue;
      }
      if (defs.length >= MAX_TOOLS) {
        omitted[r.name] = (omitted[r.name] ?? 0) + 1;
        continue;
      }
      const name = exposedName(r.name, t.name, new Set(routes.keys()));
      if (!name) continue;
      routes.set(name, { client: r.ok.client, tool: t.name });
      defs.push({ type: 'function', function: { name, description: clipDescription(t.description ?? ''), parameters: t.inputSchema } });
    }
  }
  if (Object.keys(omitted).length > 0) log.warn('MCP tool limit reached', { limit: MAX_TOOLS, omitted });

  let closed = false;
  return {
    defs,
    failed,
    has: (name) => routes.has(name),
    async call(name, args, signal) {
      const route = routes.get(name);
      if (!route) return 'Error: unknown tool';
      if (closed) return 'Error: MCP connection closed';
      const timedOut = AbortSignal.timeout(CALL_TIMEOUT_MS);
      try {
        const argObj = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
        const res = await route.client.callTool({ name: route.tool, arguments: argObj }, undefined, {
          signal: signal ? AbortSignal.any([signal, timedOut]) : timedOut,
          timeout: CALL_TIMEOUT_MS,
        });
        const text = clipText(textOf(res));
        return (res as { isError?: boolean }).isError ? `Error: ${text}` : text;
      } catch (e) {
        return `Error: ${failureText(e, signal, timedOut)}`;
      }
    },
    async close() {
      closed = true;
      await Promise.all(clients.splice(0).map((c) => c.close().catch(() => {})));
    },
  };
}

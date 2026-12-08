import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { McpServerSpec } from '@tarry/shared';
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

interface Connected {
  client: Client;
  tools: Array<{ name: string; description?: string; inputSchema: unknown }>;
}

function transportFor(spec: McpServerSpec): Transport {
  if (spec.type === 'stdio') {
    // stderr is dropped: a server's own logging may echo its environment
    return new StdioClientTransport({ command: spec.command, args: spec.args, env: spec.env, stderr: 'ignore' });
  }
  const requestInit = spec.headers ? { headers: spec.headers } : undefined;
  const url = new URL(spec.url);
  return spec.type === 'sse' ? new SSEClientTransport(url, { requestInit }) : new StreamableHTTPClientTransport(url, { requestInit });
}

/** Secret values that must not appear in any text we hand out. */
function secretsOf(spec: McpServerSpec): string[] {
  const values = spec.type === 'stdio' ? Object.values(spec.env ?? {}) : Object.values(spec.headers ?? {});
  if (spec.type !== 'stdio') {
    try {
      const u = new URL(spec.url);
      values.push(u.username, u.password, u.search.replace(/^\?/, ''));
    } catch {
      /* invalid url: nothing to extract */
    }
  }
  return values.filter((v) => v.length > 0).sort((a, b) => b.length - a.length);
}

function scrub(text: string, secrets: string[]): string {
  let out = text.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, '$1').replace(/(\bhttps?:\/\/[^\s?#]*)[?#]\S*/gi, '$1');
  for (const s of secrets) out = out.split(s).join('[redacted]');
  return out;
}

/** Failure reasons are fixed categories on purpose: SDK errors can quote commands, URLs and headers. */
function reasonFor(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === 'ENOENT') return 'command not found';
  if (code === 'EACCES') return 'command not executable';
  if (e instanceof Error && e.message === 'connect timeout') return 'timed out';
  if (typeof code === 'number') return `http ${code}`;
  if (typeof code === 'string' && /^[A-Z_]{3,30}$/.test(code)) return code.toLowerCase();
  return 'connection failed';
}

async function connectOne(spec: McpServerSpec, timeoutMs: number, signal?: AbortSignal): Promise<Connected> {
  const client = new Client({ name: 'tarry', version: '1.0.0' }, { capabilities: {} });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new Error('connect timeout')), timeoutMs);
  });
  try {
    const work = (async () => {
      await client.connect(transportFor(spec), { timeout: timeoutMs, signal });
      const { tools } = await client.listTools(undefined, { timeout: timeoutMs, signal });
      return { client, tools };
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

export async function connectOllamaMcp(
  servers: Record<string, McpServerSpec>,
  o: { timeoutMs?: number; log?: Logger; signal?: AbortSignal } = {},
): Promise<OllamaMcpBridge> {
  const log = o.log ?? nullLogger;
  const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const entries = Object.entries(servers).filter(([name]) => name !== RESERVED);

  const results = await Promise.all(
    entries.map(async ([name, spec]) => {
      try {
        return { name, spec, ok: await connectOne(spec, timeoutMs, o.signal) };
      } catch (e) {
        return { name, spec, err: reasonFor(e) };
      }
    }),
  );

  const defs: OllamaMcpBridge['defs'] = [];
  const failed: OllamaMcpBridge['failed'] = [];
  const routes = new Map<string, { client: Client; tool: string; secrets: string[] }>();
  const clients: Client[] = [];

  for (const r of results) {
    if (!r.ok) {
      failed.push({ name: r.name, reason: r.err });
      log.warn('MCP server not reachable', { server: r.name, reason: r.err });
      continue;
    }
    clients.push(r.ok.client);
    const secrets = secretsOf(r.spec);
    for (const t of r.ok.tools) {
      const name = `mcp__${r.name}__${t.name}`.slice(0, MAX_NAME);
      if (routes.has(name)) continue;
      routes.set(name, { client: r.ok.client, tool: t.name, secrets });
      defs.push({ type: 'function', function: { name, description: t.description ?? '', parameters: t.inputSchema } });
    }
  }

  let closed = false;
  return {
    defs,
    failed,
    has: (name) => routes.has(name),
    async call(name, args, signal) {
      const route = routes.get(name);
      if (!route) return 'Error: unknown tool';
      if (closed) return 'Error: MCP connection closed';
      try {
        const argObj = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
        const res = await route.client.callTool({ name: route.tool, arguments: argObj }, undefined, { signal });
        const text = clipText(scrub(textOf(res), route.secrets));
        return (res as { isError?: boolean }).isError ? `Error: ${text}` : text;
      } catch (e) {
        return `Error: ${scrub(e instanceof Error ? e.message : 'tool call failed', route.secrets)}`;
      }
    },
    async close() {
      closed = true;
      await Promise.all(clients.splice(0).map((c) => c.close().catch(() => {})));
    },
  };
}

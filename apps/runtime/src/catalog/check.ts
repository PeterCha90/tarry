import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { Language, McpServerSpec, McpType } from '@tarry/shared';
import { rt } from '../i18n.js';
import { errMessage } from '../log.js';

export type McpCheck = { ok: true; tools: number } | { ok: false; reason: string };

const DEFAULT_TIMEOUT_MS = 5000;
const MAX_REASON = 200;
// Shorter values would also blank out ordinary words in a message.
const MIN_SECRET_LEN = 4;

function secretsOf(spec: McpServerSpec): string[] {
  const values = spec.type === 'stdio' ? Object.values(spec.env ?? {}) : Object.values(spec.headers ?? {});
  return values.filter((v) => v.length >= MIN_SECRET_LEN);
}

/** One line, no URL query or userinfo, no env or header value: the reason is shown in chat. */
function safeReason(message: string, spec: McpServerSpec): string {
  let text = message.replace(/https?:\/\/[^\s"'<>)]+/gi, (raw) => {
    try {
      const u = new URL(raw);
      return `${u.protocol}//${u.host}${u.pathname}`;
    } catch {
      return '[url]';
    }
  });
  for (const s of secretsOf(spec)) text = text.split(s).join('***');
  text = text.replace(/\s+/g, ' ').trim() || 'failed';
  return text.length > MAX_REASON ? `${text.slice(0, MAX_REASON - 1)}…` : text;
}

function transportFor(spec: McpServerSpec): Transport {
  if (spec.type === 'stdio') {
    return new StdioClientTransport({
      command: spec.command,
      ...(spec.args ? { args: spec.args } : {}),
      ...(spec.env ? { env: spec.env } : {}),
      stderr: 'ignore',
    });
  }
  const init = spec.headers ? { requestInit: { headers: spec.headers } } : {};
  const url = new URL(spec.url);
  return spec.type === 'sse' ? new SSEClientTransport(url, init) : new StreamableHTTPClientTransport(url, init);
}

/** Connects, lists the tools and disconnects. Never throws: a failure becomes `{ ok: false, reason }`. */
export async function checkMcpServer(spec: McpServerSpec, timeoutMs: number = DEFAULT_TIMEOUT_MS): Promise<McpCheck> {
  const client = new Client({ name: 'tarry-check', version: '1.0.0' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let transport: Transport | undefined;
  let answered = false;
  try {
    transport = transportFor(spec);
    const work = (async (): Promise<McpCheck> => {
      await client.connect(transport);
      const { tools } = await client.listTools();
      answered = true;
      return { ok: true, tools: tools.length };
    })();
    // The attempt is abandoned on timeout; its later rejection must not become an unhandled rejection.
    work.catch(() => undefined);
    const timeout = new Promise<McpCheck>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, reason: `timed out after ${Math.round(timeoutMs / 100) / 10}s` }), timeoutMs);
    });
    return await Promise.race([work, timeout]);
  } catch (e) {
    return { ok: false, reason: safeReason(errMessage(e), spec) };
  } finally {
    clearTimeout(timer);
    // The SDK waits 2 s for a stdio child to leave on its own; one that never answered will not, so end it now.
    if (!answered && transport instanceof StdioClientTransport && transport.pid) {
      try {
        process.kill(transport.pid, 'SIGTERM');
      } catch {
        // already gone
      }
    }
    await client.close().catch(() => undefined);
  }
}

export interface McpReportRow {
  name: string;
  type: McpType | 'builtin';
  enabled: boolean;
  check?: McpCheck;
}

export function mcpReport(rows: McpReportRow[], lang: Language): string {
  const lines = rows.map((r): string => {
    if (r.type === 'builtin') {
      return r.check?.ok ? rt(lang, 'mcpBuiltin', { n: r.check.tools }) : rt(lang, 'mcpBuiltinNoCount');
    }
    const base = { name: r.name, type: r.type };
    if (!r.enabled) return rt(lang, 'mcpOff', base);
    if (!r.check) return rt(lang, 'mcpPlain', base);
    return r.check.ok ? rt(lang, 'mcpConnected', { ...base, n: r.check.tools }) : rt(lang, 'mcpFailed', { ...base, reason: r.check.reason });
  });
  return [rt(lang, 'mcpHeader'), ...lines].join('\n');
}

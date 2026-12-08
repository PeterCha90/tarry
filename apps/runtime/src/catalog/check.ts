import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { Language, McpServerSpec, McpType } from '@tarry/shared';
import { rt } from '../i18n.js';

export type McpCheck = { ok: true; tools: number } | { ok: false; reason: string };

const DEFAULT_TIMEOUT_MS = 5000;

/**
 * The reason is one of a few fixed codes, never text from the SDK, the OS or the remote server: those can
 * carry tokens, URLs or paths that must not reach the chat.
 */
const NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE']);
const CONNECTION_CLOSED = -32000;

function codeOf(e: unknown): string | number | undefined {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'string' || typeof c === 'number' ? c : undefined;
}

function classify(e: unknown): string {
  if (e instanceof UnauthorizedError) return 'http_401';
  const code = codeOf(e);
  if (code === 'ENOENT') return 'not_found';
  if (code === 'EACCES' || code === 'EPERM') return 'not_allowed';
  if (typeof code === 'number') {
    if (code >= 100 && code <= 599) return `http_${code}`;
    if (code === CONNECTION_CLOSED) return 'exited';
  }
  const causeCode = codeOf((e as { cause?: unknown } | null)?.cause);
  for (const c of [code, causeCode]) {
    if (typeof c !== 'string') continue;
    if (NETWORK_CODES.has(c) || c.startsWith('ERR_TLS') || c.startsWith('CERT_') || c.startsWith('UNABLE_TO_') || c.startsWith('ERR_SSL')) return 'unreachable';
  }
  if (e instanceof TypeError && /fetch failed/i.test(e.message)) return 'unreachable';
  return 'failed';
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

/** Connects, lists the tools and disconnects. Never throws: a failure becomes `{ ok: false, reason: <code> }`. */
export async function checkMcpServer(spec: McpServerSpec, timeoutMs: number = DEFAULT_TIMEOUT_MS, signal?: AbortSignal): Promise<McpCheck> {
  const client = new Client({ name: 'tarry-check', version: '1.0.0' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  let transport: Transport | undefined;
  let answered = false;
  try {
    if (signal?.aborted) return { ok: false, reason: 'failed' };
    transport = transportFor(spec);
    const work = (async (): Promise<McpCheck> => {
      await client.connect(transport!);
      const { tools } = await client.listTools();
      answered = true;
      return { ok: true, tools: tools.length };
    })();
    // The attempt is abandoned on timeout; its later rejection must not become an unhandled rejection.
    work.catch(() => undefined);
    const stop = new Promise<McpCheck>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), timeoutMs);
      onAbort = () => resolve({ ok: false, reason: 'failed' });
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    return await Promise.race([work, stop]);
  } catch (e) {
    return { ok: false, reason: classify(e) };
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    // The SDK waits 2 s for a stdio child to leave on its own; one that never answered will not, so end it now.
    // `pid` is null once the child has exited, so a gone process is never signalled.
    const pid = transport instanceof StdioClientTransport ? transport.pid : null;
    if (!answered && pid) {
      try {
        process.kill(pid, 'SIGTERM');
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

function reasonText(code: string, lang: Language): string {
  const http = /^http_(\d{3})$/.exec(code);
  if (http) return rt(lang, 'mcpReasonHttp', { status: http[1]! });
  switch (code) {
    case 'unavailable':
      return rt(lang, 'mcpNotAvailable');
    case 'timeout':
      return rt(lang, 'mcpReasonTimeout');
    case 'not_found':
      return rt(lang, 'mcpReasonNotFound');
    case 'not_allowed':
      return rt(lang, 'mcpReasonNotAllowed');
    case 'unreachable':
      return rt(lang, 'mcpReasonUnreachable');
    case 'exited':
      return rt(lang, 'mcpReasonExited');
    default:
      return rt(lang, 'mcpReasonFailed');
  }
}

export function mcpReport(rows: McpReportRow[], lang: Language): string {
  const lines = rows.map((r): string => {
    if (r.type === 'builtin') {
      return r.check?.ok ? rt(lang, 'mcpBuiltin', { n: r.check.tools }) : rt(lang, 'mcpBuiltinNoCount');
    }
    const base = { name: r.name, type: r.type };
    if (!r.enabled) return rt(lang, 'mcpOff', base);
    if (!r.check) return rt(lang, 'mcpPlain', base);
    return r.check.ok ? rt(lang, 'mcpConnected', { ...base, n: r.check.tools }) : rt(lang, 'mcpFailed', { ...base, reason: reasonText(r.check.reason, lang) });
  });
  return [rt(lang, 'mcpHeader'), ...lines].join('\n');
}

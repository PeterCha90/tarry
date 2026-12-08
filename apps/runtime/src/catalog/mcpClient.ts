import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { SseError, SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import type { McpServerSpec } from '@tarry/shared';

/** One way to reach a registry server, for the `/mcp` check and for the Ollama tool bridge. */
export function mcpTransport(spec: McpServerSpec): Transport {
  if (spec.type === 'stdio') {
    return new StdioClientTransport({
      command: spec.command,
      ...(spec.args ? { args: spec.args } : {}),
      ...(spec.env ? { env: spec.env } : {}),
      // a server's own logging may echo its environment
      stderr: 'ignore',
    });
  }
  const init = spec.headers ? { requestInit: { headers: spec.headers } } : {};
  const url = new URL(spec.url);
  return spec.type === 'sse' ? new SSEClientTransport(url, init) : new StreamableHTTPClientTransport(url, init);
}

/**
 * A fixed set of kinds, never text from the SDK, the OS or the remote server: those can carry tokens, URLs or
 * paths. Each caller turns a kind into its own wording.
 */
export type McpFailure =
  | { kind: 'unauthorized' }
  | { kind: 'http'; status: number }
  | { kind: 'not_found' }
  | { kind: 'not_allowed' }
  | { kind: 'timeout' }
  | { kind: 'exited' }
  | { kind: 'unreachable' }
  | { kind: 'failed' };

const NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE']);

function codeOf(e: unknown): string | number | undefined {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'string' || typeof c === 'number' ? c : undefined;
}

/**
 * An HTTP status is read only from the SDK's HTTP error types, whose `code` is the response status. A JSON-RPC
 * error code from the server (McpError) can be any number and must never be taken for one.
 */
export function classifyMcpFailure(e: unknown): McpFailure {
  if (e instanceof UnauthorizedError) return { kind: 'unauthorized' };
  if (e instanceof StreamableHTTPError || e instanceof SseError) {
    const status = codeOf(e);
    if (typeof status === 'number' && status >= 100 && status <= 599) return { kind: 'http', status };
  }
  if (e instanceof McpError) {
    if (e.code === ErrorCode.ConnectionClosed) return { kind: 'exited' };
    if (e.code === ErrorCode.RequestTimeout) return { kind: 'timeout' };
  }
  const code = codeOf(e);
  if (code === 'ENOENT') return { kind: 'not_found' };
  if (code === 'EACCES' || code === 'EPERM') return { kind: 'not_allowed' };
  const causeCode = codeOf((e as { cause?: unknown } | null)?.cause);
  for (const c of [code, causeCode]) {
    if (typeof c !== 'string') continue;
    if (NETWORK_CODES.has(c) || c.startsWith('ERR_TLS') || c.startsWith('CERT_') || c.startsWith('UNABLE_TO_') || c.startsWith('ERR_SSL')) return { kind: 'unreachable' };
  }
  if (e instanceof TypeError && /fetch failed/i.test(e.message)) return { kind: 'unreachable' };
  return { kind: 'failed' };
}

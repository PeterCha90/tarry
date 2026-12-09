import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { SseError } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';
import { classifyMcpFailure } from '../src/catalog/mcpClient.js';

describe('classifyMcpFailure', () => {
  it('takes an HTTP status only from an HTTP error type', () => {
    expect(classifyMcpFailure(new StreamableHTTPError(503, 'x'))).toEqual({ kind: 'http', status: 503 });
    expect(classifyMcpFailure(new SseError(404, 'x', {} as never))).toEqual({ kind: 'http', status: 404 });
    expect(classifyMcpFailure(new UnauthorizedError())).toEqual({ kind: 'unauthorized' });
    // a JSON-RPC error code from the server is not a status, whatever its number
    expect(classifyMcpFailure(new McpError(500, 'x'))).toEqual({ kind: 'failed' });
    expect(classifyMcpFailure(Object.assign(new Error('x'), { code: 401 }))).toEqual({ kind: 'failed' });
  });

  it('keeps the SDK codes and the OS errors apart', () => {
    expect(classifyMcpFailure(new McpError(-32000, 'closed'))).toEqual({ kind: 'exited' });
    expect(classifyMcpFailure(new McpError(-32001, 'slow'))).toEqual({ kind: 'timeout' });
    expect(classifyMcpFailure(Object.assign(new Error('x'), { code: 'ENOENT' }))).toEqual({ kind: 'not_found' });
    expect(classifyMcpFailure(Object.assign(new Error('x'), { code: 'EACCES' }))).toEqual({ kind: 'not_allowed' });
    expect(classifyMcpFailure(Object.assign(new Error('x'), { cause: { code: 'ECONNREFUSED' } }))).toEqual({ kind: 'unreachable' });
    expect(classifyMcpFailure(new Error('x'))).toEqual({ kind: 'failed' });
  });
});

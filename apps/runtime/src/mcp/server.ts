import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { errMessage, type Logger } from '../log.js';
import { callTool, TOOL_DEFS, toolJsonSchema } from '../tools/handlers.js';
import type { ToolContext } from '../tools/types.js';

export const MCP_SERVER_NAME = 'tarry';
const MAX_BODY = 2 * 1024 * 1024;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export interface McpRunHandle {
  url: string;
  token: string;
  dispose(): void;
}

/**
 * Local MCP server (Streamable HTTP, loopback only) that exposes the Tarry tools to Claude Code / Codex.
 * Every run gets its own bearer token that maps to that run's ToolContext, so tool calls always land
 * in the right job (render_ui surfaces, confirm_action) and a leaked token is useless after the run.
 */
export class McpGateway {
  private readonly runs = new Map<string, ToolContext>();
  private server: http.Server | null = null;
  private port = 0;

  constructor(
    private readonly log: Logger,
    private readonly version = '0.0.0',
  ) {}

  get listeningPort(): number {
    return this.port;
  }

  register(ctx: ToolContext): McpRunHandle {
    const token = randomBytes(24).toString('base64url');
    const key = sha(token);
    this.runs.set(key, ctx);
    return { url: `http://127.0.0.1:${this.port}/mcp`, token, dispose: () => void this.runs.delete(key) };
  }

  get activeRuns(): number {
    return this.runs.size;
  }

  async listen(port = 0): Promise<number> {
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        this.log.error('mcp request failed', errMessage(e));
        if (!res.headersSent) this.json(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: 'internal error' }, id: null });
      });
    });
    server.requestTimeout = 0; // confirm_action may wait for a human
    server.headersTimeout = 30_000;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    this.server = server;
    this.port = (server.address() as AddressInfo).port;
    return this.port;
  }

  async close(): Promise<void> {
    this.runs.clear();
    const s = this.server;
    this.server = null;
    if (s) {
      s.closeAllConnections();
      await new Promise<void>((r) => s.close(() => r()));
    }
  }

  private json(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  private hostAllowed(req: http.IncomingMessage): boolean {
    const host = String(req.headers.host ?? '').toLowerCase();
    return host === `127.0.0.1:${this.port}` || host === `localhost:${this.port}`;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!this.hostAllowed(req)) return this.json(res, 403, { error: 'forbidden host' });
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/mcp') return this.json(res, 404, { error: 'not found' });
    const auth = String(req.headers.authorization ?? '');
    const m = /^Bearer (.+)$/.exec(auth);
    const ctx = m ? this.runs.get(sha(m[1] as string)) : undefined;
    if (!ctx) {
      res.setHeader('www-authenticate', 'Bearer');
      return this.json(res, 401, { error: 'unauthorized' });
    }
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST');
      return this.json(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'stateless server: POST only' }, id: null });
    }
    const body = await readJson(req);
    const server = this.buildServer(ctx);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  private buildServer(ctx: ToolContext): Server {
    const server = new Server({ name: MCP_SERVER_NAME, version: this.version }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: TOOL_DEFS.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: toolJsonSchema(t) as { type: 'object'; [k: string]: unknown },
      })),
    }));
    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      const r = await callTool(ctx, req.params.name, req.params.arguments);
      return { content: [{ type: 'text' as const, text: r.text }], isError: r.isError === true };
    });
    return server;
  }
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > MAX_BODY) throw new Error('request body too large');
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : undefined;
}

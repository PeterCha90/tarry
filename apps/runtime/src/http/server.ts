import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { EngineSchema, EventType, wrapEvent, type AguiEnvelope, type AGUIEvent } from '@tarry/shared';
import { StateEmitter, EventHub } from '../agui/hub.js';
import { mcpSpecSchema } from '../catalog/types.js';
import { errMessage, type Logger } from '../log.js';

const BUILTIN_ORIGINS = [
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
  'http://localhost:1420',
  'http://127.0.0.1:1420',
];

export const ControlCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('switch_engine'), engine: EngineSchema }),
  z.object({ action: z.literal('reload_config'), config: z.record(z.string(), z.unknown()).optional() }),
  z.object({ action: z.literal('redetect_engines') }),
  z.object({ action: z.literal('catalog_get') }),
  z.object({ action: z.literal('skill_install'), source: z.string().min(1), replace: z.boolean().optional() }),
  z.object({ action: z.literal('skill_remove'), name: z.string().min(1) }),
  // The body carries env/headers secrets: never log it, and keep schema errors free of input values.
  z.object({ action: z.literal('mcp_add'), name: z.string().min(1), server: mcpSpecSchema, replace: z.boolean().optional() }),
  z.object({ action: z.literal('mcp_remove'), name: z.string().min(1) }),
  z.object({ action: z.literal('catalog_set_enabled'), kind: z.enum(['skill', 'mcp']), name: z.string().min(1), enabled: z.boolean() }),
  z.object({ action: z.literal('catalog_import'), kind: z.enum(['skill', 'mcp']), name: z.string().min(1) }),
  z.object({ action: z.literal('models_get') }),
  z.object({ action: z.literal('models_refresh') }),
  z.object({ action: z.literal('usage_get') }),
  z.object({ action: z.literal('gmail_status') }),
  z.object({ action: z.literal('gmail_connect') }),
  z.object({ action: z.literal('gmail_disconnect') }),
  z.object({ action: z.literal('shutdown') }),
]);
export type ControlCommand = z.infer<typeof ControlCommandSchema>;

export interface HttpServerDeps {
  token: string;
  hub: EventHub;
  state: StateEmitter;
  log: Logger;
  allowedOrigins?: string[];
  health(): Record<string, unknown>;
  control(cmd: ControlCommand): Promise<Record<string, unknown>>;
}

const digest = (s: string) => createHash('sha256').update(s).digest();

export function tokenMatches(expected: string, provided: string | null | undefined): boolean {
  if (!provided) return false;
  return timingSafeEqual(digest(expected), digest(provided));
}

const MAX_SSE_BUFFER = 8 * 1024 * 1024;

/**
 * Loopback HTTP for the Tauri host / PC webview:
 *  GET  /health   liveness (no secrets)
 *  GET  /events   SSE of AG-UI envelopes (`data: {runId,seq,event}`), bearer via header or `?token=`
 *  POST /control  {action: switch_engine | reload_config | redetect_engines | models_* | catalog_* | skill_* | mcp_* | gmail_* | shutdown}, bearer required
 * Guards: Host must be loopback (DNS-rebinding), browser Origin must be allow-listed.
 */
export class LocalHttpServer {
  private server: http.Server | null = null;
  private port = 0;
  private readonly sseClients = new Set<http.ServerResponse>();
  private readonly origins: Set<string>;

  constructor(private readonly d: HttpServerDeps) {
    this.origins = new Set([...BUILTIN_ORIGINS, ...(d.allowedOrigins ?? [])]);
  }

  get listeningPort(): number {
    return this.port;
  }

  async listen(port = 0): Promise<number> {
    const server = http.createServer((req, res) => {
      this.route(req, res).catch((e) => {
        this.d.log.error('http handler failed', errMessage(e));
        if (!res.headersSent) this.send(res, 500, { error: 'internal' });
        else res.end();
      });
    });
    server.headersTimeout = 15_000;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    this.server = server;
    this.port = (server.address() as AddressInfo).port;
    this.d.hub.onEnvelope((env) => this.fanout(env));
    return this.port;
  }

  async close(): Promise<void> {
    for (const c of this.sseClients) c.end();
    this.sseClients.clear();
    const s = this.server;
    this.server = null;
    if (s) {
      s.closeAllConnections();
      await new Promise<void>((r) => s.close(() => r()));
    }
  }

  private localSeq = 0;
  private readonly localRunId = `local-${randomUUID()}`;

  /** A named event for the local webview only (SSE); it is never broadcast to other devices. */
  emitLocal(name: string, value: unknown): void {
    const env = wrapEvent(this.localRunId, this.localSeq++, { type: EventType.CUSTOM, name, value, timestamp: Date.now() } as unknown as AGUIEvent);
    for (const c of this.sseClients) this.write(c, env);
  }

  private send(res: http.ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra });
    res.end(JSON.stringify(body));
  }

  private hostOk(req: http.IncomingMessage): boolean {
    const host = String(req.headers.host ?? '').toLowerCase();
    return host === `127.0.0.1:${this.port}` || host === `localhost:${this.port}`;
  }

  /** CORS headers for an allowed browser origin; null when the Origin is not allowed. */
  private cors(req: http.IncomingMessage): Record<string, string> | null {
    const origin = req.headers.origin;
    if (!origin) return {};
    if (!this.origins.has(origin)) return null;
    return {
      'access-control-allow-origin': origin,
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      vary: 'Origin',
    };
  }

  private bearer(req: http.IncomingMessage, url: URL): string | null {
    const m = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''));
    return m ? (m[1] as string) : url.searchParams.get('token');
  }

  private async route(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!this.hostOk(req)) return this.send(res, 403, { error: 'forbidden host' });
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (req.method === 'GET' && url.pathname === '/health') {
      return this.send(res, 200, { ok: true, ...this.d.health() });
    }

    const cors = this.cors(req);
    if (cors === null) return this.send(res, 403, { error: 'origin not allowed' });
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...cors, 'access-control-max-age': '600' });
      return void res.end();
    }
    if (!tokenMatches(this.d.token, this.bearer(req, url))) {
      return this.send(res, 401, { error: 'unauthorized' }, { ...cors, 'www-authenticate': 'Bearer' });
    }

    if (req.method === 'GET' && url.pathname === '/events') return this.sse(req, res, cors);
    if (req.method === 'POST' && url.pathname === '/control') return this.control(req, res, cors);
    return this.send(res, 404, { error: 'not found' }, cors);
  }

  private sse(req: http.IncomingMessage, res: http.ServerResponse, cors: Record<string, string>): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      ...cors,
    });
    res.write('retry: 2000\n: connected\n\n');
    for (const env of this.d.state.replay()) this.write(res, env);
    this.sseClients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    ping.unref();
    req.on('close', () => {
      clearInterval(ping);
      this.sseClients.delete(res);
    });
  }

  private write(res: http.ServerResponse, env: AguiEnvelope): void {
    res.write(`data: ${JSON.stringify(env)}\n\n`);
  }

  private fanout(env: AguiEnvelope): void {
    for (const c of this.sseClients) {
      if (c.writableLength > MAX_SSE_BUFFER) {
        // A stalled consumer must not grow our memory without bound.
        this.sseClients.delete(c);
        c.destroy();
        continue;
      }
      this.write(c, env);
    }
  }

  private async control(req: http.IncomingMessage, res: http.ServerResponse, cors: Record<string, string>): Promise<void> {
    const chunks: Buffer[] = [];
    let n = 0;
    for await (const c of req) {
      n += (c as Buffer).length;
      if (n > 256 * 1024) return this.send(res, 413, { error: 'body too large' }, cors);
      chunks.push(c as Buffer);
    }
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    } catch {
      return this.send(res, 400, { error: 'invalid json' }, cors);
    }
    const cmd = ControlCommandSchema.safeParse(body);
    if (!cmd.success) return this.send(res, 400, { error: z.prettifyError(cmd.error) }, cors);
    try {
      this.send(res, 200, { ok: true, ...(await this.d.control(cmd.data)) }, cors);
    } catch (e) {
      this.send(res, 422, { ok: false, error: errMessage(e) }, cors);
    }
  }
}

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpServerSpec } from '@tarry/shared';
import type { Logger } from '../src/log.js';
import { connectOllamaMcp, exposedName, type OllamaMcpBridge } from '../src/engines/ollamaMcp.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/mcp-tools-server.mjs', import.meta.url));
const echo = (extra: string[] = [], env?: Record<string, string>): McpServerSpec => ({
  type: 'stdio',
  command: process.execPath,
  args: [FIXTURE, ...extra],
  ...(env ? { env } : {}),
});
// a server that starts but never speaks MCP; the marker makes its process findable
const silent = (marker: string): McpServerSpec => ({ type: 'stdio', command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)', '--', marker] });

const alive = (marker: string) => {
  try {
    return execFileSync('pgrep', ['-f', marker], { encoding: 'utf8' }).trim() !== '';
  } catch {
    return false;
  }
};
const gone = (marker: string) => vi.waitFor(() => expect(alive(marker)).toBe(false), { timeout: 5000, interval: 50 });

function recordingLog() {
  const warns: Array<[string, unknown]> = [];
  const log: Logger = { debug() {}, info() {}, warn: (m, meta) => void warns.push([m, meta]), error() {} };
  return { log, warns };
}

const open: OllamaMcpBridge[] = [];
const connect = async (...a: Parameters<typeof connectOllamaMcp>) => {
  const b = await connectOllamaMcp(...a);
  open.push(b);
  return b;
};
const tmp: string[] = [];
const servers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((b) => b.close()));
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => (s.closeAllConnections(), s.close(() => r())))));
});

describe('connectOllamaMcp', () => {
  it("exposes a server's tools as Ollama functions", async () => {
    const b = await connect({ demo: echo() });
    const def = b.defs.find((d) => d.function.name === 'mcp__demo__echo');
    expect(def).toMatchObject({ type: 'function', function: { description: 'Echoes the text back' } });
    expect((def!.function.parameters as any).properties.text).toEqual({ type: 'string' });
    expect(b.has('mcp__demo__echo')).toBe(true);
    expect(b.has('create_todo')).toBe(false);
  });

  it('calls the tool and returns its text', async () => {
    const b = await connect({ demo: echo() });
    expect(await b.call('mcp__demo__echo', { text: 'hi' })).toContain('hi');
  });

  it('a server that does not start is skipped, not fatal', async () => {
    const b = await connect({ broken: { type: 'stdio', command: '/nonexistent/bin' }, demo: echo() });
    expect(b.has('mcp__demo__echo')).toBe(true);
    expect(b.failed).toHaveLength(1);
    expect(b.failed[0]!.name).toBe('broken');
    expect(b.failed[0]!.reason.length).toBeGreaterThan(0);
  });

  it("a tool's own error returns text, an unknown tool too, and neither throws", async () => {
    const b = await connect({ demo: echo() });
    expect(await b.call('mcp__demo__nope', {})).toMatch(/^Error:/);
    expect(await b.call('mcp__demo__boom', {})).toBe('Error: it broke');
  });

  it('close ends the server process', async () => {
    const marker = `close-${process.pid}`;
    const b = await connect({ demo: echo([`--marker=${marker}`]) });
    expect(alive(marker)).toBe(true);
    await b.close();
    expect(alive(marker)).toBe(false);
    expect(await b.call('mcp__demo__echo', { text: 'x' })).toMatch(/^Error:/);
  });

  it('no secrets in definitions or failures', async () => {
    const b = await connect({
      demo: echo([], { TOKEN: 's3cret' }),
      broken: { type: 'stdio', command: '/nonexistent/bin', env: { TOKEN: 's3cret' } },
      web: { type: 'http', url: 'http://user:pw@127.0.0.1:1/mcp?key=s3cret', headers: { authorization: 'Bearer s3cret' } },
    });
    expect(JSON.stringify(b.defs)).not.toContain('s3cret');
    expect(b.failed.map((f) => f.name).sort()).toEqual(['broken', 'web']);
    const all = JSON.stringify(b.failed);
    expect(all).not.toContain('s3cret');
    expect(all).not.toContain('user:pw');
  });

  it('skips the reserved name tarry', async () => {
    const b = await connect({ tarry: echo() });
    expect(b.defs).toEqual([]);
  });

  it('a server that never answers is dropped after the timeout and its process dies', async () => {
    const marker = `hang-${process.pid}`;
    const started = Date.now();
    const b = await connect({ hang: silent(marker) }, { timeoutMs: 800 });
    expect(Date.now() - started).toBeLessThan(6000);
    expect(b.failed).toEqual([{ name: 'hang', reason: 'timed out' }]);
    await gone(marker);
  });

  it('an abort during the handshake returns promptly and leaves no child', async () => {
    const marker = `abort-${process.pid}`;
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 400);
    const started = Date.now();
    const b = await connect({ hang: silent(marker) }, { timeoutMs: 20_000, signal: ac.signal });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(b.failed).toEqual([{ name: 'hang', reason: 'cancelled' }]);
    await gone(marker);
  });

  it('does not spawn anything when the signal is already aborted', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ollama-mcp-'));
    tmp.push(dir);
    const flag = join(dir, 'spawned');
    const ac = new AbortController();
    ac.abort();
    const spec: McpServerSpec = { type: 'stdio', command: process.execPath, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(flag)}, 'x')`] };
    const b = await connect({ s: spec }, { signal: ac.signal });
    expect(b.defs).toEqual([]);
    expect(existsSync(flag)).toBe(false);
  });
});

describe('what the model gets back', () => {
  it('a successful result is passed through unchanged', async () => {
    const b = await connect({ demo: echo([], { DEBUG: '1' }) });
    const link = 'see https://example.com/watch?v=abc#t=1 and user@example.com';
    expect(await b.call('mcp__demo__echo', { text: link })).toBe(`echo: ${link}`);
    expect(await b.call('mcp__demo__echo', { text: '1 + 1 = 2' })).toBe('echo: 1 + 1 = 2');
  });

  it('a failed HTTP call yields a fixed text with nothing from the spec or the error body', async () => {
    const secrets = ['SECRETTOKEN', 'SECRETPATH', 'SECRETQ'];
    const srv = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const echoed = `${req.url} ${req.headers.authorization}`;
        if (req.method !== 'POST') return void res.writeHead(405).end();
        const msg = raw ? JSON.parse(raw) : {};
        if (msg.method === 'notifications/initialized') return void res.writeHead(202).end();
        const reply = (result: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
        if (msg.method === 'initialize') return reply({ protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'h', version: '1' } });
        if (msg.method === 'tools/list') return reply({ tools: [{ name: 'ping', description: 'p', inputSchema: { type: 'object', properties: {} } }] });
        res.writeHead(500, { 'content-type': 'text/plain' }).end(`failed for ${echoed}`);
      });
    });
    servers.push(srv);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/SECRETPATH/mcp?k=SECRETQ`;
    const b = await connect({ web: { type: 'http', url, headers: { Authorization: 'Bearer SECRETTOKEN' } } });
    expect(b.failed).toEqual([]);
    const out = await b.call('mcp__web__ping', {});
    expect(out).toBe('Error: HTTP 500');
    for (const s of secrets) expect(out).not.toContain(s);
  });
});

describe('keeping the tool list small', () => {
  it('follows pagination and shares a 40-tool budget across servers in registry order', async () => {
    const { log, warns } = recordingLog();
    const b = await connect({ a: echo(['--many=30']), b: echo(['--many=30']) }, { log });
    expect(b.defs).toHaveLength(40);
    expect(b.has('mcp__a__t29')).toBe(true); // reached through the third page
    expect(b.has('mcp__b__t5')).toBe(true);
    expect(b.has('mcp__b__t6')).toBe(false);
    expect(warns.filter(([m]) => m === 'MCP tool limit reached')).toEqual([['MCP tool limit reached', { limit: 40, omitted: { b: 24 } }]]);
  });

  it('clips descriptions to 200 code points without splitting a character', async () => {
    const b = await connect({ demo: echo(['--extras']) });
    const d = b.defs.find((x) => x.function.name === 'mcp__demo__wordy')!.function.description;
    expect(Array.from(d)).toHaveLength(200);
    expect(d).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });

  it('drops a tool whose schema is over 4000 characters and says which', async () => {
    const { log, warns } = recordingLog();
    const b = await connect({ demo: echo(['--extras']) }, { log });
    expect(b.has('mcp__demo__huge')).toBe(false);
    expect(b.has('mcp__demo__echo')).toBe(true);
    expect(warns).toContainEqual(['MCP tool dropped: schema too large', { server: 'demo', tool: 'huge' }]);
  });

  it('keeps names distinct and within 64 characters when a long server name is cut', async () => {
    const b = await connect({ ['s'.repeat(60)]: echo() });
    const names = b.defs.map((d) => d.function.name);
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    for (const n of names) expect(n.length).toBeLessThanOrEqual(64);
    expect(await b.call(names[0]!, { text: 'ok' })).toBe('echo: ok');
  });
});

describe('exposedName', () => {
  it('reduces a tool name to safe characters and keeps it unique', () => {
    const taken = new Set<string>();
    const weird = exposedName('demo', 'weird name/§', taken)!;
    expect(weird).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(weird).toMatch(/^mcp__demo__weird_name__/);
    taken.add(weird);
    const plain = exposedName('demo', 'weird_name__', taken)!;
    expect(plain).toBe('mcp__demo__weird_name__');
    expect(plain).not.toBe(weird);
    expect(exposedName('demo', 'echo', new Set())).toBe('mcp__demo__echo');
    expect(exposedName('demo', 'x'.repeat(100), new Set())).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });
});

import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { McpServerSpec } from '@tarry/shared';
import { connectOllamaMcp, type OllamaMcpBridge } from '../src/engines/ollamaMcp.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/mcp-tools-server.mjs', import.meta.url));
const echo = (env?: Record<string, string>): McpServerSpec => ({ type: 'stdio', command: process.execPath, args: [FIXTURE], ...(env ? { env } : {}) });

const open: OllamaMcpBridge[] = [];
const connect = async (...a: Parameters<typeof connectOllamaMcp>) => {
  const b = await connectOllamaMcp(...a);
  open.push(b);
  return b;
};
afterEach(async () => {
  await Promise.all(open.splice(0).map((b) => b.close()));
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

  it('a failing tool call returns text, never throws', async () => {
    const b = await connect({ demo: echo() });
    expect(await b.call('mcp__demo__nope', {})).toMatch(/^Error:/);
    expect(await b.call('mcp__demo__boom', {})).toMatch(/^Error: .*it broke/);
  });

  it('close ends the server processes', async () => {
    const b = await connect({ demo: echo() });
    await b.close();
    expect(await b.call('mcp__demo__echo', { text: 'x' })).toMatch(/^Error:/);
  });

  it('no secrets in definitions or failures', async () => {
    const b = await connect({
      demo: echo({ TOKEN: 's3cret' }),
      broken: { type: 'stdio', command: '/nonexistent/bin', env: { TOKEN: 's3cret' } },
      web: { type: 'http', url: 'http://user:pw@127.0.0.1:1/mcp?key=s3cret', headers: { authorization: 'Bearer s3cret' } },
    }, { timeoutMs: 1500 });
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

  it('a server that never answers is dropped after the timeout', async () => {
    const hang: McpServerSpec = { type: 'stdio', command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'] };
    const started = Date.now();
    const b = await connect({ hang, demo: echo() }, { timeoutMs: 800 });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(b.failed.map((f) => f.name)).toEqual(['hang']);
    expect(b.has('mcp__demo__echo')).toBe(true);
  });

  it('cuts names to 64 characters', async () => {
    const b = await connect({ ['a'.repeat(60)]: echo() });
    for (const d of b.defs) expect(d.function.name.length).toBeLessThanOrEqual(64);
  });
});

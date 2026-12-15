import { execFileSync } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkMcpServer, mcpReport } from '../src/catalog/check.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/mcp-echo-server.mjs', import.meta.url));

const leftovers = (marker: string): string => {
  try {
    return execFileSync('pgrep', ['-f', marker], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};

describe('checkMcpServer', () => {
  it('connects to a working stdio server', async () => {
    const r = await checkMcpServer({ type: 'stdio', command: process.execPath, args: [FIXTURE] });
    expect(r).toEqual({ ok: true, tools: 1 });
  });

  it('reports a missing command as not_found', async () => {
    expect(await checkMcpServer({ type: 'stdio', command: '/nonexistent/bin' })).toEqual({ ok: false, reason: 'not_found' });
  });

  it('times out on a server that never answers and ends its process', async () => {
    const marker = `hang-${process.pid}-${Date.now()}`;
    const t0 = Date.now();
    const r = await checkMcpServer({ type: 'stdio', command: process.execPath, args: [FIXTURE, '--hang', marker] }, 200);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r).toEqual({ ok: false, reason: 'timeout' });
    await new Promise((res) => setTimeout(res, 100));
    expect(leftovers(marker)).toBe('');
  });

  it('leaves no child process behind after a successful check', async () => {
    const marker = `ok-${process.pid}-${Date.now()}`;
    const r = await checkMcpServer({ type: 'stdio', command: process.execPath, args: [FIXTURE, marker] });
    expect(r).toEqual({ ok: true, tools: 1 });
    expect(leftovers(marker)).toBe('');
  });

  it('stops and ends the child when aborted', async () => {
    const marker = `abort-${process.pid}-${Date.now()}`;
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 150);
    const t0 = Date.now();
    const r = await checkMcpServer({ type: 'stdio', command: process.execPath, args: [FIXTURE, '--hang', marker] }, 5000, ac.signal);
    expect(r.ok).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1500);
    await new Promise((res) => setTimeout(res, 100));
    expect(leftovers(marker)).toBe('');
  });

  it('maps a failing stdio process to exited without leaking its env', async () => {
    const r = await checkMcpServer({ type: 'stdio', command: process.execPath, args: [FIXTURE, '--env-exit'], env: { API_KEY: 'SECRETENV' } });
    expect(r).toEqual({ ok: false, reason: 'exited' });
    expect(mcpReport([{ name: 'x', type: 'stdio', enabled: true, check: r }], 'en')).not.toContain('SECRETENV');
  });

  it('maps an HTTP 401 to http_401 and shows none of the secrets', async () => {
    const server = http.createServer((req, res) => {
      const body = `bad token ${req.headers.authorization} at ${req.url}`;
      res.writeHead(401, { 'content-type': 'text/plain' }).end(body);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const port = (server.address() as AddressInfo).port;
      for (const type of ['http', 'sse'] as const) {
        const r = await checkMcpServer(
          { type, url: `http://127.0.0.1:${port}/SECRETPATH/mcp?k=SECRETQ`, headers: { Authorization: 'Bearer SECRETTOKEN' } },
          3000,
        );
        expect(r).toEqual({ ok: false, reason: 'http_401' });
        const text = mcpReport([{ name: 'web', type, enabled: true, check: r }], 'ko');
        expect(text).toContain('HTTP 401');
        expect(text).not.toMatch(/SECRETTOKEN|SECRETQ|SECRETPATH/);
      }
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });

  it('maps a refused connection to unreachable', async () => {
    const server = http.createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    await new Promise((r) => server.close(r));
    expect(await checkMcpServer({ type: 'http', url: `http://127.0.0.1:${port}/mcp` }, 3000)).toEqual({ ok: false, reason: 'unreachable' });
  });
});

describe('mcpReport', () => {
  const rows = [
    { name: 'tarry', type: 'builtin' as const, enabled: true, check: { ok: true as const, tools: 9 } },
    { name: 'files', type: 'stdio' as const, enabled: true, check: { ok: true as const, tools: 3 } },
    { name: 'web', type: 'http' as const, enabled: true, check: { ok: false as const, reason: 'timeout' } },
    { name: 'old', type: 'sse' as const, enabled: false },
  ];

  it('formats the lines in Korean', () => {
    expect(mcpReport(rows, 'ko').split('\n')).toEqual([
      'MCP 서버',
      '- tarry · 기본 제공 · 도구 9개',
      '- files · stdio · 연결됨, 도구 3개',
      '- web · http · 실패: 응답이 없어요',
      '- old · sse · 꺼짐',
    ]);
  });

  it('formats the lines in English', () => {
    expect(mcpReport(rows, 'en').split('\n')).toEqual([
      'MCP servers',
      '- tarry · built in · 9 tools',
      '- files · stdio · connected, 3 tools',
      '- web · http · failed: no answer in time',
      '- old · sse · off',
    ]);
  });
});

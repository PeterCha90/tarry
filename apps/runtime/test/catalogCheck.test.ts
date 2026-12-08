import { execFileSync } from 'node:child_process';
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

  it('reports a server that does not start', async () => {
    const r = await checkMcpServer({ type: 'stdio', command: '/nonexistent/bin' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason.length).toBeGreaterThan(0);
  });

  it('times out on a server that never answers and ends its process', async () => {
    const marker = `hang-${process.pid}-${Date.now()}`;
    const t0 = Date.now();
    const r = await checkMcpServer({ type: 'stdio', command: process.execPath, args: [FIXTURE, '--hang', marker] }, 200);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r.ok).toBe(false);
    await new Promise((res) => setTimeout(res, 100));
    expect(leftovers(marker)).toBe('');
  });

  it('keeps secrets out of the reason', async () => {
    const r = await checkMcpServer(
      { type: 'http', url: 'http://user:pw@127.0.0.1:9/mcp?token=SECRETQ', headers: { Authorization: 'Bearer HEADERSECRET' } },
      2000,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).not.toMatch(/SECRETQ|HEADERSECRET|user:pw/);
      expect(r.reason.length).toBeLessThanOrEqual(200);
      expect(r.reason).not.toContain('\n');
    }
  });
});

describe('mcpReport', () => {
  const rows = [
    { name: 'tarry', type: 'builtin' as const, enabled: true, check: { ok: true as const, tools: 9 } },
    { name: 'files', type: 'stdio' as const, enabled: true, check: { ok: true as const, tools: 3 } },
    { name: 'web', type: 'http' as const, enabled: true, check: { ok: false as const, reason: 'timed out' } },
    { name: 'old', type: 'sse' as const, enabled: false },
  ];

  it('formats the lines in Korean', () => {
    expect(mcpReport(rows, 'ko').split('\n')).toEqual([
      'MCP 서버',
      '- tarry · 기본 제공 · 도구 9개',
      '- files · stdio · 연결됨, 도구 3개',
      '- web · http · 실패: timed out',
      '- old · sse · 꺼짐',
    ]);
  });

  it('formats the lines in English', () => {
    expect(mcpReport(rows, 'en').split('\n')).toEqual([
      'MCP servers',
      '- tarry · built in · 9 tools',
      '- files · stdio · connected, 3 tools',
      '- web · http · failed: timed out',
      '- old · sse · off',
    ]);
  });
});

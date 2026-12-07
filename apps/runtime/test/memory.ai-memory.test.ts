/**
 * Integration test against the REAL bundled ai-memory binary (skipped when it is not there, e.g. fresh
 * worktrees: the binary is gitignored). Override with TARRY_AI_MEMORY_BIN. Uses a throw-away data dir.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nullLogger } from '../src/log.js';
import { MemoryService } from '../src/memory/service.js';
import { testConfig } from './helpers/config.js';

const triple = process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
const candidates = [process.env.TARRY_AI_MEMORY_BIN, new URL(`../../pc/src-tauri/binaries/ai-memory-${triple}`, import.meta.url).pathname].filter(
  (p): p is string => Boolean(p),
);

function realBinary(): string | null {
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    if (readFileSync(p).subarray(0, 2).toString() === '#!') continue; // the placeholder script
    const r = spawnSync(p, ['--version'], { encoding: 'utf8', timeout: 10_000 });
    if (r.status === 0) return p;
  }
  return null;
}

const bin = realBinary();

describe.skipIf(!bin)('MemoryService against the real ai-memory binary', () => {
  let dir: string;
  let svc: MemoryService;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tarry-aimem-'));
    svc = new MemoryService({
      getConfig: () => testConfig({ memory: { binaryPath: bin!, dataDir: dir, token: 'test-token' } }),
      log: nullLogger,
      onStatus: () => {},
    });
    await svc.configure(true);
  }, 60_000);

  afterAll(async () => {
    await svc.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('is ready, and an empty store lists / searches / queries as empty instead of erroring', async () => {
    expect(svc.current).toBe('ready');
    expect((await svc.list()).items).toEqual([]);
    expect((await svc.search('anything')).items).toEqual([]);
    expect(await svc.query('anything', svc.scope(null))).toEqual([]);
  });

  it('write -> list -> search -> query -> delete round trip across two projects', async () => {
    const a = svc.scope(null);
    const b = svc.scope('My App');
    expect(await svc.writePage(a, { path: 'conversations/2026-12-07/r1.md', body: '## 사용자\n나는 아침형 인간이야 zebrafinch', abstract: '아침형' })).toBe(true);
    expect(await svc.writePage(b, { path: 'conversations/2026-12-07/r2.md', body: '## 사용자\n배포는 금요일에 하지 않아 zebrafinch' })).toBe(true);

    const listed = await svc.list(10);
    expect(listed.items.map((i) => i.path).sort()).toEqual(['tarry/assistant/conversations/2026-12-07/r1.md', 'tarry/my-app/conversations/2026-12-07/r2.md']);

    const found = await svc.search('zebrafinch', 10);
    expect(found.items.map((i) => i.path).sort()).toEqual(listed.items.map((i) => i.path).sort());

    expect((await svc.query('zebrafinch', a)).map((h) => h.path)).toEqual(['conversations/2026-12-07/r1.md']);
    expect(await svc.beginHandoff(a, 'conv-1', '인수인계 요약')).toBe(true);

    await svc.deletePage('tarry/my-app/conversations/2026-12-07/r2.md');
    await svc.deletePage('conversations/2026-12-07/r1.md');
    expect((await svc.list(10)).items.filter((i) => i.path?.includes('conversations/'))).toEqual([]);
    expect((await svc.search('zebrafinch')).items).toEqual([]);
  });
});

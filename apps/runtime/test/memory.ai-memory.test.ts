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

  it('returns a description written under the H1 in list and search, and a rewrite keeps the page', async () => {
    const sc = svc.scope('Summaries');
    const path = 'conversations/2026-12-01/s1.md';
    expect(await svc.writePage(sc, { path, body: '## 사용자\n긴 질문 pelican', title: '긴 질문 pelican' })).toBe(true);
    const page = await svc.readPage(`tarry/summaries/${path}`);
    expect(page?.pageId).toBeTruthy();
    expect(await svc.writePage(sc, { path, kind: 'conversation', title: '짧은 제목', description: '한 줄 설명이에요.', body: '## 사용자\n긴 질문 pelican', expectedPageId: page!.pageId })).toBe(true);
    const listed = (await svc.list(10, sc)).items.find((i) => i.path?.endsWith(path))!;
    expect(listed).toMatchObject({ title: '짧은 제목', description: '한 줄 설명이에요.' });
    expect(listed.updatedAt!.slice(0, 10)).toBe('2026-12-01'); // dated by its conversation, not by the rewrite
    const found = (await svc.search('pelican', 5)).items.find((i) => i.path?.endsWith(path))!;
    expect(found).toMatchObject({ title: '짧은 제목', description: '한 줄 설명이에요.' });
    await svc.deletePage(`tarry/summaries/${path}`);
  });

  it('writes a conversation in the tier that is forgotten, and tells when a page is gone without reading it', async () => {
    const sc = svc.scope('Tiers');
    const path = 'conversations/2026-12-02/t1.md';
    const full = `tarry/tiers/${path}`;
    expect(await svc.hasPage(full)).toBe(false); // a project that does not exist yet
    expect(await svc.writePage(sc, { path, body: '## 사용자\n질문 heron', title: '질문' })).toBe(true);
    expect((await svc.readPage(full))?.tier).toBe('episodic');
    expect(await svc.hasPage(full)).toBe(true);
    expect(await svc.conversationPaths(new Date('2026-12-15T00:00:00Z'), 2)).toContain(full);
    await svc.deletePage(full);
    expect(await svc.hasPage(full)).toBe(false);
  });
});

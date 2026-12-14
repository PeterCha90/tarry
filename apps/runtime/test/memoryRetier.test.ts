import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nullLogger } from '../src/log.js';
import { retierConversations } from '../src/memory/retier.js';

type Page = { body: string; kind?: string; tier?: string; truncated?: boolean };

function harness(pages: Record<string, Page>, o: { failWrite?: string; failRead?: string } = {}) {
  const stateDir = mkdtempSync(join(tmpdir(), 'tarry-retier-'));
  const writes: Array<{ path: string; page: Record<string, unknown> }> = [];
  const reads: string[] = [];
  const memory = {
    ready: true,
    conversationPaths: async () => Object.keys(pages),
    readPage: async (path: string) => {
      reads.push(path);
      const p = pages[path];
      if (!p || path === o.failRead) return null;
      return { scope: { workspace: 'tarry', project: 'assistant' }, path: path.split('/').slice(2).join('/'), body: p.body, kind: p.kind ?? 'conversation', ...(p.tier ? { tier: p.tier } : {}), pageId: `id-${path}`, truncated: p.truncated === true };
    },
    writePage: async (_scope: unknown, page: Record<string, unknown>) => {
      if (`tarry/assistant/${String(page.path)}` === o.failWrite) return false;
      writes.push({ path: String(page.path), page });
      return true;
    },
  };
  const run = () => retierConversations({ memory: memory as never, isBusy: () => false, log: nullLogger, stateDir, sleep: async () => {} }, new AbortController().signal);
  return { stateDir, writes, reads, run };
}

const P = (n: string) => `tarry/assistant/conversations/2026-12-01/${n}.md`;

describe('one-time move of old conversations into the tier ai-memory forgets', () => {
  it('writes a semantic conversation again unchanged, and leaves the rest alone', async () => {
    const t = harness({
      [P('old')]: { body: '# 제목\n\n> 설명 ¶\n\n## 사용자\n질문', tier: 'semantic' },
      [P('new')]: { body: '# 새것\n\n내용', tier: 'episodic' },
      [P('handoff')]: { body: 'x', kind: 'handoff', tier: 'semantic' },
      [P('cut')]: { body: '# 잘림', tier: 'semantic', truncated: true },
    });
    expect(await t.run()).toEqual({ moved: 1 });
    expect(t.writes).toHaveLength(1);
    expect(t.writes[0]!.page).toMatchObject({ path: 'conversations/2026-12-01/old.md', kind: 'conversation', title: '제목', description: '설명', body: '## 사용자\n질문', expectedPageId: `id-${P('old')}` });
    expect(JSON.parse(readFileSync(join(t.stateDir, 'memory-tier.json'), 'utf8'))).toEqual({ done: true });
  });

  it('runs once: a second start reads nothing', async () => {
    const t = harness({ [P('old')]: { body: '# 제목\n\n내용', tier: 'semantic' } });
    await t.run();
    const before = t.reads.length;
    expect(await t.run()).toEqual({ moved: 0, stopped: 'done_before' });
    expect(t.reads).toHaveLength(before);
  });

  it('tries again next start when a page could not be read or written', async () => {
    for (const fail of [{ failWrite: P('old') }, { failRead: P('old') }]) {
      const t = harness({ [P('old')]: { body: '# 제목\n\n내용', tier: 'semantic' }, [P('b')]: { body: '# 둘\n\n내용', tier: 'semantic' } }, fail);
      expect(await t.run()).toEqual({ moved: 1 });
      expect((await t.run()).stopped).toBeUndefined();
    }
  });
});

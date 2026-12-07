import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryBackfill } from '../src/memory/backfill.js';
import { nullLogger } from '../src/log.js';
import type { MemoryTransport } from '../src/memory/client.js';
import { MemoryService } from '../src/memory/service.js';
import { testConfig } from './helpers/config.js';

const OLD = '## 사용자\n내일 아침에 있는 회의를 오후로 옮겨줄 수 있을까? 너무 일찍이라 힘들어\n\n## 비서\n네, 오후 3시로 옮겼어요.';

class Store implements MemoryTransport {
  pages = new Map<string, { body: string; id: string; kind: string }>();
  calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  failRead = new Set<string>();
  listTools() {
    return Promise.resolve([]);
  }
  async callTool(name: string, args: Record<string, unknown>) {
    this.calls.push({ name, args });
    const path = args.path as string;
    if (name === 'memory_recent') {
      return {
        isError: false,
        text: JSON.stringify({
          hits: [...this.pages].map(([p, v], i) => {
            const m = /^# ([^\n]*)\n+(?:> ([^\n]*?) ¶\n+)?/.exec(v.body);
            const rest = m ? v.body.slice(m[0].length) : v.body;
            return { path: p, title: m?.[1] ?? p.split('/').pop()!.replace('.md', ''), snippet: (m?.[2] ? `> ${m[2]} ¶\n\n${rest}` : rest).replace(/\s+/g, ' '), rank: 1796629533766932 - i * 1000 };
          }),
        }),
      };
    }
    if (name === 'memory_read_page') {
      const v = this.pages.get(path);
      if (!v || this.failRead.has(path)) return { isError: true, text: 'nope' };
      return { isError: false, text: JSON.stringify({ path, page_id: v.id, body: v.body, frontmatter: { kind: v.kind } }) };
    }
    if (name === 'memory_write_page') {
      this.pages.set(path, { body: args.body as string, id: `id-${this.calls.length}`, kind: String(args.kind) });
      return { isError: false, text: '{}' };
    }
    return { isError: false, text: '{}' };
  }
  async close() {}
}

async function setup(opts: { paths?: string[]; answer?: (prompt: string) => string; busy?: () => boolean; engines?: boolean } = {}) {
  const store = new Store();
  for (const p of opts.paths ?? ['conversations/2026-12-01/a.md', 'conversations/2026-12-02/b.md', 'conversations/2026-12-03/c.md']) {
    store.pages.set(p, { body: OLD, id: `id-${p}`, kind: 'conversation' });
  }
  const memory = new MemoryService({ getConfig: () => testConfig({ memory: { baseUrl: 'http://127.0.0.1:9' } }), log: nullLogger, onStatus: () => {}, transportFactory: () => store });
  await memory.configure(true);
  const asked: string[] = [];
  const engines = {
    current: 'claude-code' as const,
    available: () => (opts.engines === false ? [] : (['claude-code'] as const)),
    isAvailable: () => opts.engines !== false,
    oneShot: async (_e: string, prompt: string) => {
      asked.push(prompt);
      const a = opts.answer ?? (() => '{"title":"회의 시간 옮기기","description":"내일 아침 회의를 오후 3시로 옮겼어요."}');
      return a(prompt);
    },
  };
  const stateDir = mkdtempSync(join(tmpdir(), 'tarry-bf-'));
  const sleeps: number[] = [];
  const mk = () =>
    new MemoryBackfill({
      memory,
      engines: engines as never,
      language: async () => 'ko',
      isBusy: opts.busy ?? (() => false),
      log: nullLogger,
      stateDir,
      pauseMs: 5,
      idleMs: 7,
      sleep: async (ms) => void sleeps.push(ms),
    });
  return { store, memory, asked, stateDir, sleeps, mk };
}
const sig = new AbortController().signal;

describe('MemoryBackfill', () => {
  it('rewrites untitled pages with a model title and description, keeping the body and kind', async () => {
    const t = await setup();
    const r = await t.mk().run(sig);
    expect(r.summarized).toBe(3);
    const page = t.store.pages.get('conversations/2026-12-01/a.md')!;
    expect(page.body).toBe(`# 회의 시간 옮기기\n\n> 내일 아침 회의를 오후 3시로 옮겼어요. ¶\n\n${OLD}`);
    expect(page.kind).toBe('conversation');
    expect(t.asked[0]).toContain('내일 아침에 있는 회의를');
    // the write is conditional on the page not having changed since it was read
    expect(t.store.calls.filter((c) => c.name === 'memory_write_page').every((c) => String(c.args.expected_page_id).startsWith('id-'))).toBe(true);
  });

  it('does a page at most once: a second run, even after a restart, asks nothing', async () => {
    const t = await setup();
    await t.mk().run(sig);
    const asked = t.asked.length;
    expect((await t.mk().run(sig)).summarized).toBe(0);
    expect(t.asked).toHaveLength(asked);
  });

  it('marks a page whose answer was unusable so it is not retried', async () => {
    const t = await setup({ paths: ['conversations/2026-12-01/a.md'], answer: () => 'no json' });
    expect((await t.mk().run(sig)).summarized).toBe(0);
    expect(JSON.parse(readFileSync(join(t.stateDir, 'memory-summaries.json'), 'utf8')).attempted).toEqual(['tarry/assistant/conversations/2026-12-01/a.md']);
    await t.mk().run(sig);
    expect(t.asked).toHaveLength(1);
  });

  it('stops at the first engine error without marking the page', async () => {
    let n = 0;
    const t = await setup({
      answer: () => {
        if (++n === 2) throw new Error('quota');
        return '{"title":"제목","description":"설명이에요."}';
      },
    });
    const r = await t.mk().run(sig);
    expect(r).toMatchObject({ summarized: 1, stopped: 'error' });
    expect(t.asked).toHaveLength(2);
    // next start continues with the pages that are left
    n = 10;
    expect((await t.mk().run(sig)).summarized).toBe(2);
  });

  it('skips pages that already have a description or a short title, and non-conversation pages', async () => {
    const t = await setup({ paths: [] });
    t.store.pages.set('conversations/2026-12-01/done.md', { body: `# 제목\n\n> 설명 ¶\n\n${OLD}`, id: 'x', kind: 'conversation' });
    t.store.pages.set('conversations/2026-12-01/short.md', { body: `# 짧은 제목\n\n${OLD}`, id: 'y', kind: 'conversation' });
    t.store.pages.set('handoffs/c1.md', { body: '# 엔진 전환 인수인계\n\nx', id: 'z', kind: 'handoff' });
    t.store.pages.set('prefs/x.md', { body: 'plain', id: 'w', kind: 'note' });
    expect((await t.mk().run(sig)).summarized).toBe(0);
    expect(t.asked).toHaveLength(0);
  });

  it('summarizes pages with a long first-question title', async () => {
    const t = await setup({ paths: [] });
    t.store.pages.set('conversations/2026-12-01/long.md', { body: `# ${'긴 질문 '.repeat(15)}\n\n${OLD}`, id: 'y', kind: 'conversation' });
    expect((await t.mk().run(sig)).summarized).toBe(1);
  });

  it('waits while a job is running and works only a few pages at a time with pauses', async () => {
    let busyFor = 2;
    const t = await setup({ busy: () => busyFor-- > 0 });
    const r = await t.mk().run(sig);
    expect(r.summarized).toBe(3);
    expect(t.sleeps.filter((s) => s === 7)).toHaveLength(2); // idle waits
    expect(t.sleeps.filter((s) => s === 5).length).toBeGreaterThanOrEqual(2); // pauses between pages
  });

  it('does nothing without an engine, and stops when aborted', async () => {
    const none = await setup({ engines: false });
    expect(await none.mk().run(sig)).toMatchObject({ summarized: 0, stopped: 'no_engine' });
    const ac = new AbortController();
    const t = await setup({ answer: () => (ac.abort(), '{"title":"a","description":"b 설명이에요."}') });
    expect(await t.mk().run(ac.signal)).toMatchObject({ summarized: 0, stopped: 'aborted' });
  });
});

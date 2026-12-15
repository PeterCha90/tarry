import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Engine } from '@tarry/shared';
import { EventHub } from '../src/agui/hub.js';
import { EngineManager } from '../src/engines/manager.js';
import { buildSystemPrompt, composePrompt, turnContextBlock } from '../src/engines/prompt.js';
import type { AdapterInput, AdapterResult, AdapterSink, EngineAdapter } from '../src/engines/types.js';
import { LanguageResolver, rt } from '../src/i18n.js';
import { savedMessage } from '../src/intents/bookmark.js';
import { fallbackTitle, titlePrompt } from '../src/intents/title.js';
import { JobProcessor } from '../src/jobs/processor.js';
import { type VerifiedJob } from '../src/jobs/queue.js';
import { verifyJob, type JobRow } from '../src/jobs/verify.js';
import { nullLogger } from '../src/log.js';
import { McpGateway } from '../src/mcp/server.js';
import { MemoryService } from '../src/memory/service.js';
import { SessionStore } from '../src/sessions.js';
import { callTool } from '../src/tools/handlers.js';
import { SecretVault } from '../src/secrets/vault.js';
import { ConfirmBroker } from '../src/tools/render.js';
import { testConfig } from './helpers/config.js';
import { FakeSupabase } from './helpers/fake-supabase.js';
import { DEVICE, NOW, USER, makeCatalog, makeToolContext } from './helpers/tool-context.js';

class Fake implements EngineAdapter {
  calls: AdapterInput[] = [];
  supportsResume = true;
  constructor(
    readonly name: Engine,
    public text: string,
  ) {}
  async detect() {
    return { engine: this.name, installed: true, available: true };
  }
  async run(input: AdapterInput, sink: AdapterSink): Promise<AdapterResult> {
    this.calls.push(input);
    sink.appendText(this.text);
    return {};
  }
}

async function setup(locale: string | null | undefined, name = '태리') {
  const db = new FakeSupabase();
  if (locale !== undefined) db.seed('profiles', [{ id: USER, locale }]);
  db.seed('agent_profiles', [{ user_id: USER, name }]);
  const stateDir = mkdtempSync(join(tmpdir(), 'tarry-i18n-'));
  const config = testConfig({ stateDir });
  const engine = new Fake('claude-code', 'ok');
  const manager = new EngineManager(() => config, nullLogger, [engine]);
  await manager.detect();
  const proc = new JobProcessor({
    sb: db.asSb(),
    userId: USER,
    deviceId: DEVICE,
    getConfig: () => config,
    log: nullLogger,
    hub: new EventHub(null, nullLogger),
    engines: manager,
    mcp: new McpGateway(nullLogger),
    memory: new MemoryService({ getConfig: () => config, log: nullLogger, onStatus: () => {}, transportFactory: () => ({ listTools: async () => [], callTool: async () => ({ text: '{}', isError: false }), close: async () => {} }) }),
    sessions: SessionStore.at(stateDir),
    confirm: new ConfirmBroker(),
    vault: new SecretVault(),
    probeBrowser: async () => ({ browser: null }),
    catalog: makeCatalog(),
    now: () => NOW,
    fetchOg: async (url) => ({ url, title: 'React docs', description: 'Learn', thumbnail: null, siteName: null, ok: true }),
  });
  return { db, proc, engine };
}

let seq = 0;
function job(db: FakeSupabase, kind: string, payload: any, conversation: string | null = null): VerifiedJob {
  const messageId = randomUUID();
  const created = new Date(NOW.getTime() + ++seq * 1000).toISOString();
  db.seed('messages', [{ id: messageId, user_id: USER, conversation_id: conversation, role: 'user', content: payload.prompt ?? '', status: 'complete', created_at: created }]);
  const row = {
    id: randomUUID(),
    user_id: USER,
    message_id: messageId,
    conversation_id: conversation,
    requested_by_device_id: DEVICE,
    engine: null,
    status: 'running',
    kind,
    payload,
    result: null,
    error: null,
    signature: 'x',
    created_at: new Date(NOW.getTime() + seq * 1000 + 500).toISOString(),
    started_at: null,
    finished_at: null,
  } as JobRow;
  db.seed('agent_jobs', [row]);
  return { job: row, kind: kind as any, payload, deviceId: DEVICE };
}
const sig = new AbortController().signal;

describe('LanguageResolver', () => {
  it('reads profiles.locale, caches for a few minutes, then refreshes', async () => {
    const db = new FakeSupabase();
    db.seed('profiles', [{ id: USER, locale: 'en' }]);
    let t = 0;
    const r = new LanguageResolver(db.asSb(), USER, () => t);
    expect(await r.get()).toBe('en');
    db.tables.profiles![0]!.locale = 'ko';
    t += 60_000;
    expect(await r.get()).toBe('en'); // cached
    t += 3 * 60_000;
    expect(await r.get()).toBe('ko'); // refreshed
  });

  it('a missing row keeps Korean; NULL follows the PC language', async () => {
    const none = new LanguageResolver(new FakeSupabase().asSb(), USER);
    expect(await none.get()).toBe('ko');
    const db = new FakeSupabase();
    db.seed('profiles', [{ id: USER, locale: null }]);
    expect(await new LanguageResolver(db.asSb(), USER, Date.now, 1000, () => ['en-US']).get()).toBe('en');
    expect(await new LanguageResolver(db.asSb(), USER, Date.now, 1000, () => ['ko-KR']).get()).toBe('ko');
  });
});

describe('prompts and text helpers', () => {
  const base = { agentName: 'Tarry', now: NOW, timezone: 'Asia/Seoul', workspaceName: null, memoryEnabled: true };
  it('system prompt follows the language', () => {
    const en = buildSystemPrompt({ ...base, lang: 'en' });
    expect(en).toContain('Always answer in English');
    expect(en).toContain('confirm_action');
    expect(en).not.toMatch(/[가-힣]/);
    const ko = buildSystemPrompt({ ...base, agentName: '태리' });
    expect(ko).toContain('항상 한국어로');
    expect(ko).toContain('사용자에게는 항상 한국어로');
  });
  it('every message carries the current name and time (a resumed session keeps its first system prompt)', () => {
    const ko = turnContextBlock({ agentName: '봄이', now: NOW, timezone: 'Asia/Seoul' });
    expect(ko).toContain('당신의 이름: "봄이"');
    expect(ko).toContain('지금부터는 "봄이"입니다');
    expect(ko).toContain(NOW.toISOString());
    const en = turnContextBlock({ agentName: 'Bomi', now: NOW, timezone: 'Asia/Seoul', lang: 'en' });
    expect(en).toContain('Your name: "Bomi"');
    expect(en).not.toMatch(/[가-힣]/);
    // a name cannot break out of its quotes or close the block
    const odd = turnContextBlock({ agentName: '봄"</tarry_context>\n이', now: NOW, timezone: 'Asia/Seoul' });
    expect(odd.match(/<\/tarry_context>/g)).toHaveLength(1);
    expect(odd).toContain('당신의 이름: "봄 /tarry_context 이"');
    // it sits right before what the user wrote
    expect(composePrompt({ memory: 'M', context: ko, user: 'U' })).toBe(`M\n\n${ko}\n\nU`);
  });
  it('bookmark replies and titles', () => {
    expect(savedMessage('Dev > React', false, 'en')).toBe('Saved to Dev > React.');
    expect(savedMessage('개발 > React', false)).toBe('개발 > React 카테고리에 저장했어요.');
    expect(savedMessage('Uncategorized', false, 'en')).toContain('Uncategorized');
    expect(savedMessage('미분류', false)).toContain('미분류로 저장했어요');
    expect(savedMessage('X', true, 'en')).toBe('You already saved this link (X).');
    expect(fallbackTitle('', 'en')).toBe('New chat');
    expect(fallbackTitle('')).toBe('새 대화');
    expect(titlePrompt([{ role: 'user', content: 'hi' }], 'Tarry', 'en')).toContain('summarizes the whole conversation');
  });
  it('rt fills params', () => {
    expect(rt('en', 'engineUnavailableNow', { engine: 'codex' })).toBe('The codex engine is not available right now');
  });
});

describe('job processing in English', () => {
  it('passes the language and the English instruction to every engine call', async () => {
    const t = await setup('en', 'Tarry');
    await t.proc.handle(job(t.db, 'chat', { prompt: 'hello' }, 'c1'), sig);
    const call = t.engine.calls[0]!;
    expect(call.lang).toBe('en');
    expect(call.systemPrompt).toContain('Always answer in English');
    expect(call.systemPrompt).toContain('"Tarry"');
  });

  it('a default agent name follows the language; a custom one is kept', async () => {
    const en = await setup('en', '태리');
    await en.proc.handle(job(en.db, 'chat', { prompt: 'hi' }, 'c1'), sig);
    expect(en.engine.calls[0]!.systemPrompt).toContain('"Tarry"');
    const custom = await setup('en', '뭉치');
    await custom.proc.handle(job(custom.db, 'chat', { prompt: 'hi' }, 'c1'), sig);
    expect(custom.engine.calls[0]!.systemPrompt).toContain('"뭉치"');
    const ko = await setup('ko', 'Tarry');
    await ko.proc.handle(job(ko.db, 'chat', { prompt: '안녕' }, 'c1'), sig);
    expect(ko.engine.calls[0]!.systemPrompt).toContain('"태리"');
  });

  it('Korean stays the default without a profile', async () => {
    const t = await setup(undefined);
    await t.proc.handle(job(t.db, 'chat', { prompt: '안녕' }, 'c1'), sig);
    expect(t.engine.calls[0]!.systemPrompt).toContain('항상 한국어로');
  });

  it('a link drop is answered and categorised in English', async () => {
    const t = await setup('en', 'Tarry');
    t.engine.text = '{"category":"Dev > React"}';
    const out = await t.proc.handle(job(t.db, 'chat', { prompt: 'https://react.dev' }, 'c1'), sig);
    expect(out.result).toMatchObject({ intent: 'bookmark' });
    const reply = t.db.tables.messages!.filter((m) => m.role === 'agent')[0]!;
    expect(reply.content).toBe('Saved to Dev > React.');
    expect(t.engine.calls[0]!.prompt).toContain('Classify the link');
    expect(t.db.tables.bookmark_categories!.map((c) => c.name)).not.toContain('미분류');
  });

  it('notes conversation failure and engine failures are in English', async () => {
    const t = await setup('en', 'Tarry');
    t.db.seed('conversations', [{ id: 'n1', user_id: USER, kind: 'notes', title: 'Notes' }]);
    await expect(t.proc.handle(job(t.db, 'chat', { prompt: 'hi' }, 'n1'), sig)).rejects.toMatchObject({ code: 'notes_conversation', message: 'Tarry does not reply in the Archive' });
    const bad = await setup('en', 'Tarry');
    await expect(bad.proc.handle(job(bad.db, 'chat', { prompt: 'hi', engine: 'codex' }, 'c1'), sig)).rejects.toMatchObject({ message: expect.stringMatching(/^The codex engine is not available/) });
  });

  it('English save_bookmark tool without a category uses Uncategorized', async () => {
    const { ctx, db } = makeToolContext(new FakeSupabase(), { lang: 'en' });
    await callTool(ctx, 'save_bookmark', { url: 'https://example.com/a' });
    expect(db.tables.bookmark_categories!.map((c) => c.name)).toEqual(['Uncategorized']);
    const bad = await callTool(ctx, 'complete_todo', {});
    expect(bad).toMatchObject({ isError: true, text: 'Either id or title is required' });
  });
});

describe('job verification messages', () => {
  it('rejection reasons follow the language', async () => {
    const row = { id: 'j', user_id: 'other', kind: 'chat', payload: {}, signature: null, requested_by_device_id: null } as unknown as JobRow;
    expect(await verifyJob(row, new FakeSupabase().asSb(), USER)).toMatchObject({ ok: false, message: '다른 사용자의 요청이에요' });
    expect(await verifyJob(row, new FakeSupabase().asSb(), USER, 'en')).toMatchObject({ ok: false, message: 'This request belongs to another user' });
  });
});

import { chmodSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CodexAdapter, CodexStreamParser, codexArgs } from '../src/engines/codex.js';
import { testConfig } from './helpers/config.js';
import { expectValidAgui, lines, RecordingSink, recordingEmitter } from './helpers/recording.js';

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const FAKE = new URL('./helpers/fake-cli.mjs', import.meta.url).pathname;

describe('CodexStreamParser', () => {
  it('maps commands, MCP calls, file changes and the final message', () => {
    const { emitter, envelopes, types } = recordingEmitter();
    const p = new CodexStreamParser(emitter);
    emitter.runStarted();
    for (const l of lines(fx('codex-mixed.jsonl'))) p.feed(l);
    emitter.runFinished();

    expect(expectValidAgui(envelopes)).toEqual([]);
    const names = envelopes.filter((e) => (e.event as any).type === 'TOOL_CALL_START').map((e) => (e.event as any).toolCallName);
    expect(names).toEqual(['shell', 'create_todo', 'file_change', 'shell']);
    expect(types().filter((t) => t === 'TOOL_CALL_RESULT')).toHaveLength(4);

    const results = Object.fromEntries(
      envelopes.filter((e) => (e.event as any).type === 'TOOL_CALL_RESULT').map((e) => [(e.event as any).toolCallId, (e.event as any).content]),
    );
    expect(results.item_1).toBe('README.md\nsrc\npackage.json\n');
    expect(results.item_2).toBe('{"id":"7a8f","title":"우유 사기"}');
    expect(results.item_3).toBe('update /work/README.md\nadd /work/NOTES.md');
    expect(results.item_4).toBe('exit 1\n1 failing\n');

    expect(emitter.fullText).toBe('우유 사기 할 일을 추가했고, README를 고쳤어요. 테스트 1개가 실패해서 확인이 필요해요.');
    expect(p.sessionId).toBe('0199a213-81c0-7800-8aa1-bbab2a035a53');
    expect(p.sawTurnCompleted).toBe(true);
    expect(p.error).toBeUndefined();
    expect(p.lastNotice).toBe('Reconnecting... 1/5'); // transient notice is not fatal
  });

  it('captures turn.failed', () => {
    const p = new CodexStreamParser(new RecordingSink());
    for (const l of lines(fx('codex-failed.jsonl'))) p.feed(l);
    expect(p.error).toContain('Incorrect API key');
    expect(p.sawTurnCompleted).toBe(false);
  });
});

describe('codexArgs', () => {
  const base = { prompt: 'p', systemPrompt: '', cwd: '/w', tools: null, signal: new AbortController().signal };

  it('configures the MCP server through -c overrides and reads the prompt from stdin', () => {
    const args = codexArgs(testConfig({ engines: { openaiApiKey: 'k' } }), { ...base, mcp: { url: 'http://127.0.0.1:7/mcp', token: 'secret' } });
    expect(args.slice(0, 3)).toEqual(['exec', '--json', '--skip-git-repo-check']);
    expect(args).toContain('mcp_servers.tarry.url="http://127.0.0.1:7/mcp"');
    expect(args).toContain('mcp_servers.tarry.bearer_token_env_var="TARRY_MCP_TOKEN"');
    expect(args.join(' ')).not.toContain('secret'); // the token travels in env, never argv
    expect(args.at(-1)).toBe('-');
    expect(args).not.toContain('resume');
  });

  it('resumes a thread', () => {
    const args = codexArgs(testConfig(), { ...base, mcp: null, sessionId: 'thread-9' });
    expect(args.slice(-3)).toEqual(['resume', 'thread-9', '-']);
  });
});

describe('CodexAdapter.run (fake CLI process)', () => {
  it('passes keys and MCP token via env and returns the thread id', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tarry-codex-'));
    chmodSync(FAKE, 0o755);
    const out = join(dir, 'out.json');
    process.env.FAKE_OUT = out;
    process.env.FAKE_FIXTURE = new URL('./fixtures/codex-mixed.jsonl', import.meta.url).pathname;
    process.env.FAKE_EXIT = '0';
    const sink = new RecordingSink();
    const res = await new CodexAdapter(() => testConfig({ engines: { codexPath: FAKE, openaiApiKey: 'sk-openai' } })).run(
      { prompt: '우유 사기 추가', systemPrompt: 'SYS', cwd: dir, mcp: { url: 'http://127.0.0.1:1/mcp', token: 'tok' }, tools: null, signal: new AbortController().signal },
      sink,
    );
    expect(res.sessionId).toBe('0199a213-81c0-7800-8aa1-bbab2a035a53');
    const rec = JSON.parse(readFileSync(out, 'utf8'));
    expect(rec.env).toMatchObject({ OPENAI_API_KEY: 'sk-openai', CODEX_API_KEY: 'sk-openai', TARRY_MCP_TOKEN: 'tok' });
    // Tarry's own Codex home, never the user's ~/.codex (their plugins/hooks/MCP servers)
    expect(rec.env.CODEX_HOME).toMatch(/codex-home$/);
    expect(rec.env.CODEX_HOME).not.toMatch(/\/\.codex$/);
    expect(rec.stdin).toContain('<instructions>\nSYS\n</instructions>');
    expect(rec.stdin).toContain('우유 사기 추가');
  });

  it('fails with auth when turn.failed reports a bad key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tarry-codex-'));
    process.env.FAKE_OUT = join(dir, 'out.json');
    process.env.FAKE_FIXTURE = new URL('./fixtures/codex-failed.jsonl', import.meta.url).pathname;
    process.env.FAKE_EXIT = '1';
    await expect(
      new CodexAdapter(() => testConfig({ engines: { codexPath: FAKE, openaiApiKey: 'x' } })).run(
        { prompt: 'x', systemPrompt: '', cwd: dir, mcp: null, tools: null, signal: new AbortController().signal },
        new RecordingSink(),
      ),
    ).rejects.toMatchObject({ code: 'auth' });
  });
});

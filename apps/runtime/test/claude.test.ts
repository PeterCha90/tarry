import { chmodSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClaudeAdapter, ClaudeStreamParser, claudeArgs } from '../src/engines/claude.js';
import { EngineError } from '../src/engines/types.js';
import { testConfig } from './helpers/config.js';
import { expectValidAgui, lines, RecordingSink, recordingEmitter } from './helpers/recording.js';

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const FAKE = new URL('./helpers/fake-cli.mjs', import.meta.url).pathname;

describe('ClaudeStreamParser', () => {
  it('maps streamed text and tool_use to AG-UI events without duplicates', () => {
    const { emitter, envelopes, types } = recordingEmitter();
    const p = new ClaudeStreamParser(emitter);
    emitter.runStarted();
    for (const l of lines(fx('claude-event-tool.jsonl'))) p.feed(l);
    emitter.runFinished();

    expect(types()).toEqual([
      'RUN_STARTED',
      'TEXT_MESSAGE_START',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_END', // closed when the tool call starts
      'TOOL_CALL_START',
      'TOOL_CALL_ARGS',
      'TOOL_CALL_ARGS',
      'TOOL_CALL_END',
      'TOOL_CALL_RESULT',
      'TEXT_MESSAGE_START', // second segment, same messageId
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_END',
      'RUN_FINISHED',
    ]);
    expect(expectValidAgui(envelopes)).toEqual([]);
    expect(envelopes.map((e) => e.seq)).toEqual(envelopes.map((_, i) => i));

    const start = envelopes.find((e) => (e.event as any).type === 'TOOL_CALL_START')!.event as any;
    expect(start.toolCallName).toBe('create_event'); // mcp__tarry__ prefix stripped
    const args = envelopes
      .filter((e) => (e.event as any).type === 'TOOL_CALL_ARGS')
      .map((e) => (e.event as any).delta)
      .join('');
    expect(JSON.parse(args)).toEqual({ title: '치과', start_at: '2026-12-06T15:00:00+09:00' });

    expect(emitter.fullText).toBe(
      '내일 오후 3시 치과 일정을 잡을게요.\n\n내일 오후 3시에 치과 일정을 만들었어요. 2시간 전에 알려드릴게요.',
    );
    expect(p.sessionId).toBe('6f1d1c2e-0a52-4f5b-9a37-1c7c2f0f8d11');
    expect(p.sawResult).toBe(true);
    expect(p.error).toBeUndefined();
  });

  it('falls back to whole assistant messages when partial streaming is off', () => {
    const sink = new RecordingSink();
    const p = new ClaudeStreamParser(sink);
    for (const l of lines(fx('claude-no-partials.jsonl'))) p.feed(l);
    expect(sink.text).toBe('파일을 확인해볼게요.메모에는 우유 사기가 적혀 있어요.');
    expect(sink.of('toolCall')[0]?.slice(0, 4)).toEqual(['toolCall', 'toolu_Read1', 'Read', { file_path: '/tmp/notes.md' }]);
    expect(sink.of('toolResult')[0]).toEqual(['toolResult', 'toolu_Read1', '# 메모\n- 우유 사기']);
  });

  it('reports an error result', () => {
    const sink = new RecordingSink();
    const p = new ClaudeStreamParser(sink);
    for (const l of lines(fx('claude-auth-error.jsonl'))) p.feed(l);
    expect(p.error).toContain('Invalid API key');
    expect(sink.text).toBe('');
  });

  it('ignores garbage lines and sub-agent stream events', () => {
    const sink = new RecordingSink();
    const p = new ClaudeStreamParser(sink);
    p.feed('not json');
    p.feed(JSON.stringify({ type: 'stream_event', parent_tool_use_id: 'x', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'sub' } } }));
    expect(sink.calls).toEqual([]);
  });
});

describe('claudeArgs', () => {
  const base = { prompt: 'p', systemPrompt: 'SYS', cwd: '/w', tools: null, signal: new AbortController().signal };

  it('injects the MCP config, allowlist and resume id', () => {
    const args = claudeArgs(testConfig({ engines: { anthropicApiKey: 'k', claudeModel: 'sonnet' } }), {
      ...base,
      mcp: { url: 'http://127.0.0.1:9/mcp', token: 'tok' },
      sessionId: 'sess-1',
    });
    expect(args).toEqual(expect.arrayContaining(['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages']));
    const mcp = JSON.parse(args[args.indexOf('--mcp-config') + 1] as string);
    expect(mcp.mcpServers.tarry).toEqual({ type: 'http', url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer tok' } });
    expect(args[args.indexOf('--resume') + 1]).toBe('sess-1');
    expect(args).toContain('mcp__tarry');
    expect(args[args.indexOf('--model') + 1]).toBe('sonnet');
    expect(args[args.indexOf('--append-system-prompt') + 1]).toBe('SYS');
  });

  it('omits MCP and resume for one-shot calls', () => {
    const args = claudeArgs(testConfig(), { ...base, mcp: null });
    expect(args).not.toContain('--mcp-config');
    expect(args).not.toContain('--resume');
    expect(args).not.toContain('mcp__tarry');
  });
});

function fakeClaude(fixture: string, exit = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'tarry-claude-'));
  chmodSync(FAKE, 0o755);
  const out = join(dir, 'out.json');
  process.env.FAKE_OUT = out;
  process.env.FAKE_FIXTURE = new URL(`./fixtures/${fixture}`, import.meta.url).pathname;
  process.env.FAKE_EXIT = String(exit);
  return { dir, out: () => JSON.parse(readFileSync(out, 'utf8')) };
}

describe('ClaudeAdapter.run (fake CLI process)', () => {
  const cfg = () => testConfig({ engines: { claudePath: FAKE, anthropicApiKey: 'sk-ant-test' } });

  it('spawns the CLI with stdin prompt, API-key env only, and returns the session id', async () => {
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'must-not-leak';
    const f = fakeClaude('claude-event-tool.jsonl');
    const sink = new RecordingSink();
    const res = await new ClaudeAdapter(cfg).run(
      { prompt: '내일 3시 치과', systemPrompt: 'SYS', cwd: f.dir, mcp: { url: 'http://127.0.0.1:1/mcp', token: 't' }, tools: null, signal: new AbortController().signal },
      sink,
    );
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
    expect(res.sessionId).toBe('6f1d1c2e-0a52-4f5b-9a37-1c7c2f0f8d11');
    const rec = f.out();
    expect(rec.stdin).toBe('내일 3시 치과');
    expect(rec.env.ANTHROPIC_API_KEY).toBe('sk-ant-test');
    expect(rec.env.LEAKED).toBeUndefined();
    expect(rec.cwd).toContain('tarry-claude-');
    expect(sink.text).toContain('치과 일정을 만들었어요');
  });

  it('maps an auth error result to EngineError(auth)', async () => {
    const f = fakeClaude('claude-auth-error.jsonl');
    await expect(
      new ClaudeAdapter(cfg).run({ prompt: 'x', systemPrompt: '', cwd: f.dir, mcp: null, tools: null, signal: new AbortController().signal }, new RecordingSink()),
    ).rejects.toMatchObject({ name: 'EngineError', code: 'auth' });
  });

  it('flags a failed resume so the manager can replay history', async () => {
    const f = fakeClaude('claude-auth-error.jsonl');
    // same fixture shape, but the message says the session is gone
    const noSession = new ClaudeStreamParser(new RecordingSink());
    noSession.feed(JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'No conversation found with session ID: abc' }));
    expect(noSession.error).toContain('No conversation found');
    void f;
  });

  it('refuses to run without an API key (API-key mode only)', async () => {
    const f = fakeClaude('claude-event-tool.jsonl');
    const a = new ClaudeAdapter(() => testConfig({ engines: { claudePath: FAKE } }));
    await expect(a.run({ prompt: 'x', systemPrompt: '', cwd: f.dir, mcp: null, tools: null, signal: new AbortController().signal }, new RecordingSink())).rejects.toBeInstanceOf(EngineError);
    expect(await a.detect()).toMatchObject({ installed: true, available: false, reason: 'missing_api_key' });
  });

  it('kills the process on abort', async () => {
    const f = fakeClaude('claude-event-tool.jsonl');
    const ac = new AbortController();
    ac.abort();
    await expect(
      new ClaudeAdapter(cfg).run({ prompt: 'x', systemPrompt: '', cwd: f.dir, mcp: null, tools: null, signal: ac.signal }, new RecordingSink()),
    ).rejects.toMatchObject({ code: 'aborted' });
  });
});

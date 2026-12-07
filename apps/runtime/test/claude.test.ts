import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { Options as SdkOptions } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { ClaudeAdapter, ClaudeStreamParser, claudeQueryOptions, type ClaudeQuery } from '../src/engines/claude.js';
import { EngineError } from '../src/engines/types.js';
import { childEnv } from '../src/engines/process.js';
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

describe('claudeQueryOptions', () => {
  const base = { prompt: 'p', systemPrompt: 'SYS', cwd: '/w', tools: null, signal: new AbortController().signal };

  it('injects the MCP server, allowlist, preset prompt and resume id', () => {
    const ac = new AbortController();
    const o = claudeQueryOptions(
      testConfig({ engines: { anthropicApiKey: 'k', claudeModel: 'sonnet' } }),
      { ...base, mcp: { url: 'http://127.0.0.1:9/mcp', token: 'tok' }, sessionId: 'sess-1' },
      '/bin/claude',
      ac,
    );
    expect(o.pathToClaudeCodeExecutable).toBe('/bin/claude');
    expect(o.abortController).toBe(ac);
    expect(o.includePartialMessages).toBe(true);
    expect(o.mcpServers?.tarry).toEqual({ type: 'http', url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer tok' } });
    expect(o.resume).toBe('sess-1');
    expect(o.allowedTools).toContain('mcp__tarry');
    expect(o.model).toBe('sonnet');
    expect(o.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: 'SYS' });
    expect(o.env?.ANTHROPIC_API_KEY).toBe('k');
    // no user/project settings: the user's ~/.claude plugins (claude-mem), hooks and styles stay out
    expect(o.settingSources).toEqual([]);
  });

  it("turns Claude Code's own auto-memory off (Tarry's memory is ai-memory only), despite CLAUDE_* env stripping", () => {
    process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '0';
    const o = claudeQueryOptions(testConfig({ engines: { anthropicApiKey: 'k' } }), { ...base, mcp: null }, '/bin/claude', new AbortController());
    delete process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY;
    expect(o.env?.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe('1');
    expect(o.settings).toEqual({ autoMemoryEnabled: false });
  });

  it('omits MCP and resume for one-shot calls, and never passes plan credentials', () => {
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'must-not-leak';
    const o = claudeQueryOptions(testConfig({ engines: { anthropicApiKey: 'k' } }), { ...base, mcp: null }, '/bin/claude', new AbortController());
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
    expect(o.mcpServers).toBeUndefined();
    expect(o.resume).toBeUndefined();
    expect(o.allowedTools).not.toContain('mcp__tarry');
    expect(o.env?.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
  });

  it("maps the 'manual' permission mode to the SDK's 'default'", () => {
    const o = claudeQueryOptions(testConfig({ engines: { claudePermissionMode: 'manual' } }), { ...base, mcp: null }, '/bin/claude', new AbortController());
    expect(o.permissionMode).toBe('default');
  });
});

/** A stand-in for the SDK's query(): replays a fixture and records the options it got. */
function fakeQuery(fixture: string, opts: { throwAfter?: Error; waitForAbort?: boolean } = {}) {
  const calls: { prompt: string; options?: SdkOptions }[] = [];
  const impl: ClaudeQuery = async function* (args) {
    calls.push(args);
    if (opts.waitForAbort) {
      await new Promise<void>((resolve) => args.options?.abortController?.signal.addEventListener('abort', () => resolve(), { once: true }));
      throw new Error('aborted by controller');
    }
    for (const l of lines(fx(fixture))) yield JSON.parse(l);
    if (opts.throwAfter) throw opts.throwAfter;
  };
  return { impl, calls };
}

describe('ClaudeAdapter.run (Agent SDK)', () => {
  const cfg = () => testConfig({ engines: { claudePath: FAKE, anthropicApiKey: 'sk-ant-test' } });
  const input = (signal = new AbortController().signal) => ({ prompt: '내일 3시 치과', systemPrompt: 'SYS', cwd: tmpdir(), mcp: null, tools: null, signal });

  it('runs the SDK with the installed binary and returns the session id', async () => {
    const q = fakeQuery('claude-event-tool.jsonl');
    const sink = new RecordingSink();
    const res = await new ClaudeAdapter(cfg, q.impl).run(input(), sink);
    expect(res.sessionId).toBe('6f1d1c2e-0a52-4f5b-9a37-1c7c2f0f8d11');
    expect(q.calls[0]?.prompt).toBe('내일 3시 치과');
    expect(q.calls[0]?.options?.pathToClaudeCodeExecutable).toBe(FAKE);
    expect(q.calls[0]?.options?.env?.ANTHROPIC_API_KEY).toBe('sk-ant-test');
    expect(sink.text).toContain('치과 일정을 만들었어요');
  });

  it('maps an auth error result to EngineError(auth)', async () => {
    const q = fakeQuery('claude-auth-error.jsonl');
    await expect(new ClaudeAdapter(cfg, q.impl).run(input(), new RecordingSink())).rejects.toMatchObject({ name: 'EngineError', code: 'auth' });
  });

  it('reports an SDK failure with the result error when there is one', async () => {
    const q = fakeQuery('claude-auth-error.jsonl', { throwAfter: new Error('Claude Code process exited with code 1') });
    await expect(new ClaudeAdapter(cfg, q.impl).run(input(), new RecordingSink())).rejects.toMatchObject({ code: 'auth' });
  });

  it('flags a failed resume so the manager can replay history', () => {
    const noSession = new ClaudeStreamParser(new RecordingSink());
    noSession.feed(JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'No conversation found with session ID: abc' }));
    expect(noSession.error).toContain('No conversation found');
  });

  it('refuses to run without an API key (API-key mode only)', async () => {
    const q = fakeQuery('claude-event-tool.jsonl');
    const a = new ClaudeAdapter(() => testConfig({ engines: { claudePath: FAKE } }), q.impl);
    await expect(a.run(input(), new RecordingSink())).rejects.toBeInstanceOf(EngineError);
    expect(q.calls).toHaveLength(0);
    expect(await a.detect()).toMatchObject({ installed: true, available: false, reason: 'missing_api_key' });
  });

  it('aborts the SDK run when the job is cancelled', async () => {
    const q = fakeQuery('claude-event-tool.jsonl', { waitForAbort: true });
    const ac = new AbortController();
    const run = new ClaudeAdapter(cfg, q.impl).run(input(ac.signal), new RecordingSink());
    setTimeout(() => ac.abort(), 10);
    await expect(run).rejects.toMatchObject({ code: 'aborted' });
  });

  it('does not start when already cancelled', async () => {
    const q = fakeQuery('claude-event-tool.jsonl');
    const ac = new AbortController();
    ac.abort();
    await expect(new ClaudeAdapter(cfg, q.impl).run(input(ac.signal), new RecordingSink())).rejects.toMatchObject({ code: 'aborted' });
    expect(q.calls).toHaveLength(0);
  });
});

describe('childEnv (engine subprocess env)', () => {
  it("drops a parent Claude Code session's config, routing and credentials", () => {
    const env = childEnv(
      { ANTHROPIC_API_KEY: 'mine' },
      {
        PATH: '/usr/bin',
        HOME: '/Users/x',
        CLAUDE_CONFIG_DIR: '/other/profile',
        CLAUDE_CODE_ENTRYPOINT: 'orca',
        CLAUDE_CODE_SESSION_ID: 's',
        CLAUDE_EFFORT: 'max',
        CLAUDECODE: '1',
        ANTHROPIC_BASE_URL: 'https://gateway',
        ANTHROPIC_AUTH_TOKEN: 't',
      },
    );
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/Users/x', ANTHROPIC_API_KEY: 'mine' });
  });
});

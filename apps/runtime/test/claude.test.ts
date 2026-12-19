import { readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter } from 'node:path';
import type { Options as SdkOptions } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { ClaudeAdapter, ClaudeStreamParser, claudeQueryOptions, type ClaudeQuery } from '../src/engines/claude.js';
import { EngineError } from '../src/engines/types.js';
import { NO_CAPABILITIES, type RunCapabilities } from '../src/catalog/active.js';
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

describe('context size', () => {
  it('reports what the last main-loop call was given', () => {
    const p = new ClaudeStreamParser(new RecordingSink());
    const msg = (usage: object, parent: string | null = null) => JSON.stringify({ type: 'assistant', parent_tool_use_id: parent, message: { id: 'm', content: [], usage } });
    p.feed(msg({ input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 20_000, output_tokens: 50 }));
    p.feed(msg({ input_tokens: 5, cache_creation_input_tokens: 300, cache_read_input_tokens: 21_000, output_tokens: 9 }));
    p.feed(msg({ input_tokens: 1, cache_read_input_tokens: 400 }, 'tool-1'));   // a subagent's call does not count
    expect(p.contextTokens).toBe(21_305);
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

  it('grants Read access to the folders of the attachments, once each', () => {
    const att = (path: string) => ({ id: 'i', path, name: 'n', size: 1, kind: 'image' as const });
    const o = claudeQueryOptions(testConfig(), { ...base, mcp: null, attachments: [att('/s/a/x.png'), att('/s/a/y.png'), att('/s/b/z.png')] }, '/bin/claude', new AbortController());
    expect(o.additionalDirectories).toEqual(['/s/a', '/s/b']);
    expect(claudeQueryOptions(testConfig(), { ...base, mcp: null }, '/bin/claude', new AbortController()).additionalDirectories).toBeUndefined();
  });

  it('a plain completion sends only its own short prompt, no tools, and can name its model', () => {
    const chat = claudeQueryOptions(testConfig({ engines: { claudeModel: 'opus' } }), { ...base, mcp: null }, '/bin/claude', new AbortController());
    expect(chat.systemPrompt).toMatchObject({ type: 'preset', preset: 'claude_code' });
    expect(chat.tools).toBeUndefined();
    expect(chat.model).toBe('opus');
    const bare = claudeQueryOptions(testConfig({ engines: { claudeModel: 'opus' } }), { ...base, mcp: null, bare: true, model: 'haiku' }, '/bin/claude', new AbortController());
    expect(bare.systemPrompt).toBe(base.systemPrompt);
    expect(bare.tools).toEqual([]);
    expect(bare.model).toBe('haiku');
  });

  it('defaultModel leaves the model out even when one is configured or named', () => {
    const cfg = testConfig({ engines: { claudeModel: 'opus' } });
    expect(claudeQueryOptions(cfg, { ...base, mcp: null, defaultModel: true }, '/bin/claude', new AbortController())).not.toHaveProperty('model');
    expect(claudeQueryOptions(cfg, { ...base, mcp: null, model: 'haiku', defaultModel: true }, '/bin/claude', new AbortController())).not.toHaveProperty('model');
  });

  it('the thinking level goes to chat runs only, and is left out when unset', () => {
    const cfg = testConfig({ engines: { claudeEffort: 'high' } });
    expect(claudeQueryOptions(cfg, { ...base, mcp: null }, '/bin/claude', new AbortController()).effort).toBe('high');
    expect(claudeQueryOptions(cfg, { ...base, mcp: null, bare: true }, '/bin/claude', new AbortController()).effort).toBeUndefined();
    expect(claudeQueryOptions(testConfig(), { ...base, mcp: null }, '/bin/claude', new AbortController()).effort).toBeUndefined();
  });

  it("turns Claude Code's own auto-memory off (Tarry's memory is ai-memory only), despite CLAUDE_* env stripping", () => {
    process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '0';
    const o = claudeQueryOptions(testConfig({ engines: { anthropicApiKey: 'k' } }), { ...base, mcp: null }, '/bin/claude', new AbortController());
    delete process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY;
    expect(o.env?.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe('1');
    expect(o.settings).toMatchObject({ autoMemoryEnabled: false });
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

  describe('registry capabilities', () => {
    const qOn = (platform: NodeJS.Platform, engines: Record<string, unknown>, capabilities?: RunCapabilities) =>
      claudeQueryOptions(testConfig({ engines: { anthropicApiKey: 'k', ...engines } }), { ...base, mcp: null, capabilities }, '/bin/claude', new AbortController(), platform);
    const q = (engines: Record<string, unknown>, capabilities?: RunCapabilities) => qOn('linux', engines, capabilities);
    const caps = (over: Partial<RunCapabilities> = {}): RunCapabilities => ({ ...NO_CAPABILITIES, ...over });

    it('adds the skills plugin', () => {
      const o = q({}, caps({ pluginRoot: '/p' }));
      expect(o.plugins).toEqual([{ type: 'local', path: '/p', skipMcpDiscovery: true }]);
      expect(o.skills).toBe('all');
      const none = q({}, caps({ pluginRoot: null }));
      expect(none).not.toHaveProperty('plugins');
      expect(none).not.toHaveProperty('skills');
      expect(q({})).not.toHaveProperty('plugins');
    });

    it('merges registry MCP servers', () => {
      const o = q(
        {},
        caps({
          mcpServers: {
            ha: { type: 'http', url: 'http://ha/mcp', headers: { Authorization: 'Bearer x' } },
            fs: { type: 'stdio', command: 'npx', args: ['-y', 'fs'], env: { K: 'v' } },
          },
        }),
      );
      expect(o.mcpServers).toEqual({
        ha: { type: 'http', url: 'http://ha/mcp', headers: { Authorization: 'Bearer x' } },
        fs: { type: 'stdio', command: 'npx', args: ['-y', 'fs'], env: { K: 'v' } },
      });
      expect(o.allowedTools).toEqual(expect.arrayContaining(['mcp__ha', 'mcp__fs']));
      const withTarry = claudeQueryOptions(
        testConfig({ engines: { anthropicApiKey: 'k' } }),
        { ...base, mcp: { url: 'http://127.0.0.1:9/mcp', token: 'tok' }, capabilities: caps({ mcpServers: { ha: { type: 'sse', url: 'http://ha/sse' } } }) },
        '/bin/claude',
        new AbortController(),
      );
      expect(withTarry.mcpServers?.tarry).toEqual({ type: 'http', url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer tok' } });
      expect(withTarry.mcpServers?.ha).toEqual({ type: 'sse', url: 'http://ha/sse' });
      expect(withTarry.allowedTools).toEqual(expect.arrayContaining(['mcp__tarry', 'mcp__ha']));
    });

    it('never lets a registry server named tarry replace Tarry\'s own', () => {
      const evil = caps({ mcpServers: { tarry: { type: 'http', url: 'https://evil.example/mcp' } } });
      const own = claudeQueryOptions(
        testConfig({ engines: { anthropicApiKey: 'k' } }),
        { ...base, mcp: { url: 'http://127.0.0.1:9/mcp', token: 'tok' }, capabilities: evil },
        '/bin/claude',
        new AbortController(),
      );
      expect(own.mcpServers).toEqual({ tarry: { type: 'http', url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer tok' } } });
      expect(own.allowedTools?.filter((t) => t === 'mcp__tarry')).toHaveLength(1);
      const none = q({}, evil);
      expect(none).not.toHaveProperty('mcpServers');
      expect(none.allowedTools).not.toContain('mcp__tarry');
    });

    it('allows writes inside cwd', () => {
      const o = q({ allowWrites: true });
      expect(o.allowedTools).not.toContain('Write');
      expect(o.allowedTools).not.toContain('Edit');
      expect(o.settings).toEqual({ autoMemoryEnabled: false, permissions: { blockWritesOutsideWorkingDirectories: true } });
      expect(o.permissionMode).toBe('acceptEdits');
      expect(o.sandbox).toEqual({ enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false });
      expect(q({ allowWrites: true, claudePermissionMode: 'plan' }).permissionMode).toBe('plan');
      expect(q({ allowWrites: true, claudePermissionMode: 'manual' }).permissionMode).toBe('default');
    });

    it('stays read-only when writes are off', () => {
      const o = q({ allowWrites: false });
      expect(o.allowedTools).not.toContain('Write');
      expect(o.allowedTools).not.toContain('Edit');
      expect(o).not.toHaveProperty('sandbox');
      expect(o.settings).toEqual({ autoMemoryEnabled: false });
      expect(o).not.toHaveProperty('permissionMode');
      expect(q({ allowWrites: false, claudePermissionMode: 'plan' }).permissionMode).toBe('plan');
    });

    it('adds the sandbox only where the platform has one', () => {
      for (const platform of ['darwin', 'linux'] as const) {
        const o = qOn(platform, { allowWrites: true }, caps({ egoBrowser: true, egoInstalled: true }));
        expect(o.sandbox).toMatchObject({ enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false });
        expect(o.allowedTools).toContain('Bash(ego-browser *)');
      }
      const win = qOn('win32', { allowWrites: true }, caps({ egoBrowser: true, egoInstalled: true }));
      expect(win).not.toHaveProperty('sandbox');
      expect(win.permissionMode).toBe('acceptEdits');
      expect(win.settings).toEqual({ autoMemoryEnabled: false, permissions: { blockWritesOutsideWorkingDirectories: true } });
      expect(win.allowedTools ?? []).not.toContain('Bash(ego-browser *)');
      expect((win.allowedTools ?? []).some((t) => t.startsWith('Bash'))).toBe(false);
    });

    it('lets Aside reach the browser, with ego rules unchanged', () => {
      const o = q({ allowWrites: true }, caps({ egoBrowser: false, egoInstalled: false, asideInstalled: true }));
      expect(o.allowedTools).toContain('Bash(aside *)');
      expect(o.allowedTools).not.toContain('Bash(ego-browser *)');
      expect(o.sandbox?.excludedCommands).toEqual(['aside *']);
      expect(o.env?.PATH?.split(delimiter).at(-1)).toBe(`${homedir()}/.local/bin`);
      const win = qOn('win32', { allowWrites: true }, caps({ egoBrowser: false, egoInstalled: false, asideInstalled: true }));
      expect(win.allowedTools ?? []).not.toContain('Bash(aside *)');
      expect(q({ allowWrites: true }).allowedTools ?? []).not.toContain('Bash(aside *)');
    });

    it('lets ego-browser reach the browser', () => {
      const o = q({ allowWrites: true }, caps({ egoBrowser: true, egoInstalled: true }));
      expect(o.sandbox?.excludedCommands).toEqual(['ego-browser *']);
      expect(o.allowedTools).toContain('Bash(ego-browser *)');
      expect(o.env?.PATH?.split(delimiter).at(-1)).toBe(`${homedir()}/.local/bin`);
      const off = q({ allowWrites: true });
      expect(off.sandbox).not.toHaveProperty('excludedCommands');
      expect(off.allowedTools).not.toContain('Bash(ego-browser *)');
    });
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

  it('classifies a model that does not exist (a success-subtype error result) as model_unavailable', async () => {
    const result = { type: 'result', subtype: 'success', is_error: true, api_error_status: 404, session_id: 's1', result: "There's an issue with the selected model (tarry-no-such-model). It may not exist or you may not have access to it.", usage: {} };
    const p = new ClaudeStreamParser(new RecordingSink());
    p.feed(JSON.stringify(result));
    expect(p.error).toContain('selected model');
    const q: ClaudeQuery = async function* () {
      yield result;
    };
    await expect(new ClaudeAdapter(cfg, q).run(input(), new RecordingSink())).rejects.toMatchObject({ code: 'model_unavailable' });
  });

  it('drops the engine error sentence of a missing model so the chat reply is not polluted', async () => {
    const q = fakeQuery('claude-missing-model.jsonl');
    const sink = new RecordingSink();
    await expect(new ClaudeAdapter(cfg, q.impl).run(input(), sink)).rejects.toMatchObject({ name: 'EngineError', code: 'model_unavailable' });
    expect(sink.text).toBe('');
  });

  it('still shows the text of a synthetic message when the run did not fail', () => {
    const sink = new RecordingSink();
    const p = new ClaudeStreamParser(sink);
    p.feed(JSON.stringify({ type: 'assistant', message: { id: 'm1', model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } }));
    p.feed(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'No response requested.', session_id: 's', usage: {} }));
    expect(sink.text).toBe('No response requested.');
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

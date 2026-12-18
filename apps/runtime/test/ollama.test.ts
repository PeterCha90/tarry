import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OllamaAdapter, ndjson, ollamaToolDefs } from '../src/engines/ollama.js';
import { testConfig } from './helpers/config.js';
import { FakeSupabase } from './helpers/fake-supabase.js';
import { expectValidAgui, RecordingSink, recordingEmitter } from './helpers/recording.js';
import { makeToolContext, USER } from './helpers/tool-context.js';

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

let server: http.Server | undefined;
afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = undefined;
});

async function fakeOllama(handler: (body: any, n: number) => { status?: number; body: string }) {
  const requests: any[] = [];
  server = http.createServer((req, res) => {
    if (req.url === '/api/tags') {
      res.setHeader('content-type', 'application/json');
      return void res.end(JSON.stringify({ models: [{ name: 'qwen3:8b' }] }));
    }
    if (req.url === '/api/version') return void res.end(JSON.stringify({ version: '0.12.0' }));
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw);
      requests.push(body);
      const r = handler(body, requests.length);
      res.writeHead(r.status ?? 200, { 'content-type': 'application/x-ndjson' });
      res.end(r.body);
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  return { url, requests };
}

describe('ndjson', () => {
  it('reassembles lines split across chunks', async () => {
    const enc = new TextEncoder();
    const parts = ['{"a":1}\n{"a"', ':2}\n', '{"a":3}'];
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        parts.forEach((p) => c.enqueue(enc.encode(p)));
        c.close();
      },
    });
    const out: unknown[] = [];
    for await (const o of ndjson(body)) out.push(o);
    expect(out).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
  });
});

describe('OllamaAdapter', () => {
  it('detects models', async () => {
    const o = await fakeOllama(() => ({ body: '' }));
    const info = await new OllamaAdapter(() => testConfig({ engines: { ollamaUrl: o.url } })).detect();
    expect(info).toMatchObject({ engine: 'ollama', available: true, models: ['qwen3:8b'], version: '0.12.0' });
  });

  it('reports unavailable when nothing listens', async () => {
    const info = await new OllamaAdapter(() => testConfig({ engines: { ollamaUrl: 'http://127.0.0.1:1' } })).detect();
    expect(info.available).toBe(false);
  });

  it('runs the tool loop: function call -> tool result -> streamed answer', async () => {
    const o = await fakeOllama((_b, n) => ({ body: fx(n === 1 ? 'ollama-tool-call.ndjson' : 'ollama-final-text.ndjson') }));
    const db = new FakeSupabase();
    const { ctx } = makeToolContext(db);
    const { emitter, envelopes } = recordingEmitter();
    emitter.runStarted();
    const res = await new OllamaAdapter(() => testConfig({ engines: { ollamaUrl: o.url } })).run(
      {
        prompt: '내일 저녁 6시까지 우유 사기',
        systemPrompt: 'SYS',
        cwd: '/tmp',
        history: [{ role: 'user', content: '안녕' }, { role: 'assistant', content: '안녕하세요' }],
        mcp: null,
        tools: ctx,
        signal: new AbortController().signal,
      },
      emitter,
    );
    emitter.runFinished();

    // request shape
    expect(o.requests).toHaveLength(2);
    expect(o.requests[0].messages.map((m: any) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(o.requests[0].tools.map((t: any) => t.function.name)).toContain('create_todo');
    expect(o.requests[1].messages.at(-2).tool_calls[0].function.name).toBe('create_todo');
    expect(o.requests[1].messages.at(-1)).toMatchObject({ role: 'tool', tool_name: 'create_todo' });

    // the tool really ran (against the fake DB)
    expect(db.tables.todos).toHaveLength(1);
    expect(db.tables.todos?.[0]).toMatchObject({ title: '우유 사기', user_id: USER, due_at: '2026-12-06T09:00:00.000Z' });

    // events
    const types = envelopes.map((e) => (e.event as any).type);
    expect(types).toEqual([
      'RUN_STARTED',
      'TOOL_CALL_START',
      'TOOL_CALL_ARGS',
      'TOOL_CALL_END',
      'TOOL_CALL_RESULT',
      'TEXT_MESSAGE_START',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_END',
      'RUN_FINISHED',
    ]);
    expect(expectValidAgui(envelopes)).toEqual([]);
    expect(res.finalText).toBe('내일 저녁 6시까지 우유 사기를 추가했어요.');
    expect(res.usage).toMatchObject({ prompt_tokens: 498, completion_tokens: 24 });
  });

  it('retries without tools for models that do not support them', async () => {
    const o = await fakeOllama((b) =>
      b.tools ? { status: 400, body: JSON.stringify({ error: 'registry.ollama.ai/library/gemma:2b does not support tools' }) } : { body: fx('ollama-final-text.ndjson') },
    );
    const sink = new RecordingSink();
    const { ctx } = makeToolContext();
    await new OllamaAdapter(() => testConfig({ engines: { ollamaUrl: o.url } })).run(
      { prompt: 'x', systemPrompt: '', cwd: '/tmp', mcp: null, tools: ctx, signal: new AbortController().signal },
      sink,
    );
    expect(o.requests[0].tools).toBeDefined();
    expect(o.requests[1].tools).toBeUndefined();
    expect(sink.text).toContain('우유 사기');
  });

  it('sends the thinking switch, and answers without it when the model cannot think', async () => {
    const run = async (think: boolean | undefined, refuse: boolean) => {
      const o = await fakeOllama((b) =>
        refuse && b.think !== undefined ? { status: 400, body: JSON.stringify({ error: '"gemma:2b" does not support thinking' }) } : { body: fx('ollama-final-text.ndjson') },
      );
      const sink = new RecordingSink();
      await new OllamaAdapter(() => testConfig({ engines: { ollamaUrl: o.url, ...(think === undefined ? {} : { ollamaThink: think }) } })).run(
        { prompt: 'x', systemPrompt: '', cwd: '/tmp', mcp: null, tools: null, signal: new AbortController().signal },
        sink,
      );
      return { o, sink };
    };
    expect((await run(undefined, false)).o.requests[0].think).toBeUndefined();
    expect((await run(false, false)).o.requests[0].think).toBe(false);
    const r = await run(true, true);
    expect(r.o.requests[0].think).toBe(true);
    expect(r.o.requests[1].think).toBeUndefined();
    expect(r.sink.text).toContain('우유 사기');
  });

  it('exposes every Tarry tool as a function definition', () => {
    const names = ollamaToolDefs().map((t) => t.function.name);
    expect(names).toEqual(
      expect.arrayContaining(['render_ui', 'create_todo', 'list_todos', 'complete_todo', 'create_event', 'list_events', 'save_bookmark', 'list_bookmarks', 'confirm_action']),
    );
    for (const t of ollamaToolDefs()) expect((t.function.parameters as any).type).toBe('object');
  });
});

describe('OllamaAdapter with registry MCP servers', () => {
  const FIXTURE = fileURLToPath(new URL('./fixtures/mcp-tools-server.mjs', import.meta.url));
  // unique per test file run, so parallel test files cannot be mistaken for leftovers
  const MARKER = `ollama-test-${process.pid}`;
  const caps = {
    pluginRoot: null,
    skills: [],
    egoBrowser: false, egoInstalled: false,
    mcpServers: { demo: { type: 'stdio' as const, command: process.execPath, args: [FIXTURE, `--marker=${MARKER}`] } },
  };
  const echoCall = JSON.stringify({
    model: 'qwen3:8b',
    message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'mcp__demo__echo', arguments: { text: 'hello' } } }] },
    done: false,
  }) + '\n' + JSON.stringify({ model: 'qwen3:8b', message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop' }) + '\n';
  const children = () => {
    try {
      return execFileSync('pgrep', ['-f', MARKER], { encoding: 'utf8' }).trim();
    } catch {
      return '';
    }
  };
  // a connect that was aborted mid-handshake lets the child exit on its own a few ms later
  const gone = () => vi.waitFor(() => expect(children()).toBe(''), { timeout: 3000, interval: 50 });
  const run = (url: string, capabilities: typeof caps | undefined, signal = new AbortController().signal) => {
    const { ctx } = makeToolContext();
    const sink = new RecordingSink();
    const p = new OllamaAdapter(() => testConfig({ engines: { ollamaUrl: url } })).run(
      { prompt: 'x', systemPrompt: '', cwd: '/tmp', mcp: null, tools: ctx, signal, capabilities },
      sink,
    );
    return { p, sink };
  };

  it("offers registry MCP tools next to Tarry's own", async () => {
    const o = await fakeOllama(() => ({ body: fx('ollama-final-text.ndjson') }));
    await run(o.url, caps).p;
    const names = o.requests[0].tools.map((t: any) => t.function.name);
    expect(names).toContain('create_todo');
    expect(names).toContain('mcp__demo__echo');
  });

  it('routes a bridged tool call and feeds the result back', async () => {
    const o = await fakeOllama((_b, n) => ({ body: n === 1 ? echoCall : fx('ollama-final-text.ndjson') }));
    const { p, sink } = run(o.url, caps);
    await p;
    expect(o.requests[1].messages.at(-1)).toMatchObject({ role: 'tool', tool_name: 'mcp__demo__echo' });
    expect(o.requests[1].messages.at(-1).content).toContain('hello');
    expect(sink.kinds().filter((k) => k.startsWith('tool'))).toEqual(['toolStart', 'toolArgs', 'toolEnd', 'toolResult']);
  });

  it('works without capabilities', async () => {
    const o = await fakeOllama(() => ({ body: fx('ollama-final-text.ndjson') }));
    await run(o.url, undefined).p;
    expect(o.requests[0].tools.map((t: any) => t.function.name).some((n: string) => n.startsWith('mcp__'))).toBe(false);
  });

  it('closes the bridge when the run ends and when it is aborted', async () => {
    const o = await fakeOllama(() => ({ body: fx('ollama-final-text.ndjson') }));
    await run(o.url, caps).p;
    await gone();

    const failing = await fakeOllama(() => ({ status: 500, body: 'nope' }));
    await expect(run(failing.url, caps).p).rejects.toThrow();
    await gone();

    const ac = new AbortController();
    ac.abort();
    await expect(run(o.url, caps, ac.signal).p).rejects.toThrow();
    await gone();
  });
});

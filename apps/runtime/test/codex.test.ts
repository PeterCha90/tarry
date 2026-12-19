import { chmodSync, existsSync, lstatSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, statSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CodexAdapter, CodexStreamParser, classify, codexArgs } from '../src/engines/codex.js';
import type { AdapterInput } from '../src/engines/types.js';
import { codexSupports } from '../src/catalog/target.js';
import { codexConfigToml, linkCodexSkills, writeCodexConfig } from '../src/engines/codexConfig.js';
import { Catalog } from '../src/catalog/registry.js';
import { nullLogger } from '../src/log.js';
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

  it('a run model beats the configured one, and defaultModel drops both', () => {
    const input = { prompt: 'x', systemPrompt: '', cwd: '/tmp', mcp: null, tools: null, signal: new AbortController().signal };
    const cfg = testConfig({ engines: { codexModel: 'm1' } });
    const args = (extra: object) => codexArgs(cfg, { ...input, ...extra });
    expect(args({}).slice(args({}).indexOf('-m'), args({}).indexOf('-m') + 2)).toEqual(['-m', 'm1']);
    const a = args({ model: 'm2' });
    expect(a.slice(a.indexOf('-m'), a.indexOf('-m') + 2)).toEqual(['-m', 'm2']);
    expect(args({ model: 'm2', defaultModel: true })).not.toContain('-m');
  });
  it('names the model and the thinking level for chat, and leaves the level out of background jobs', () => {
    const cfg = testConfig({ engines: { codexModel: 'some-model', codexEffort: 'high' } });
    const chat = codexArgs(cfg, { prompt: 'x', systemPrompt: '', cwd: '/tmp', mcp: null, tools: null, signal: new AbortController().signal });
    expect(chat.join(' ')).toContain('-m some-model');
    expect(chat).toContain('model_reasoning_effort="high"');
    const bg = codexArgs(cfg, { prompt: 'x', systemPrompt: '', cwd: '/tmp', mcp: null, tools: null, bare: true, signal: new AbortController().signal });
    expect(bg.join(' ')).not.toContain('model_reasoning_effort');
    expect(codexArgs(testConfig(), { prompt: 'x', systemPrompt: '', cwd: '/tmp', mcp: null, tools: null, signal: new AbortController().signal }).join(' ')).not.toContain('model_reasoning_effort');
  });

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

  it('uses read-only when writes are off', () => {
    const off = codexArgs(testConfig({ engines: { allowWrites: false } }), { ...base, mcp: null });
    expect(off).toContain('sandbox_mode="read-only"');
    const on = codexArgs(testConfig({ engines: { allowWrites: true } }), { ...base, mcp: null });
    expect(on).toContain('sandbox_mode="workspace-write"');
  });

  it('passes image attachments with --image, before another flag on a fresh run', () => {
    const att = (path: string, kind: 'image' | 'text' = 'image') => ({ id: 'i', path, name: 'n', size: 1, kind });
    const args = codexArgs(testConfig(), { ...base, mcp: null, attachments: [att('/a/1.png'), att('/a/2.jpg'), att('/a/n.txt', 'text'), att('/a/c,d.png')] });
    const i = args.indexOf('--image');
    expect(args[i + 1]).toBe('/a/1.png,/a/2.jpg');
    expect(args[i + 2]!.startsWith('-')).toBe(true);
    expect(args.at(-1)).toBe('-');
    expect(codexArgs(testConfig(), { ...base, mcp: null, attachments: [att('/a/n.txt', 'text')] })).not.toContain('--image');
  });

  it('passes --image after `resume <id>` and before the prompt marker', () => {
    const args = codexArgs(testConfig(), { ...base, mcp: null, sessionId: 't1', attachments: [{ id: 'i', path: '/a/1.png', name: '1.png', size: 1, kind: 'image' }] });
    expect(args.slice(-5)).toEqual(['resume', 't1', '--image', '/a/1.png', '-']);
    expect(args.filter((a) => a === '--image')).toHaveLength(1);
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
    const res = await new CodexAdapter(() => testConfig({ engines: { codexPath: FAKE, openaiApiKey: 'sk-openai' }, stateDir: dir })).run(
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
      new CodexAdapter(() => testConfig({ engines: { codexPath: FAKE, openaiApiKey: 'x' }, stateDir: dir })).run(
        { prompt: 'x', systemPrompt: '', cwd: dir, mcp: null, tools: null, signal: new AbortController().signal },
        new RecordingSink(),
      ),
    ).rejects.toMatchObject({ code: 'auth' });
  });
});

const ha = { type: 'http' as const, url: 'https://ha.local/mcp', headers: { Authorization: 'Bearer s3cret-header' } };
const fs = { type: 'stdio' as const, command: 'npx', args: ['-y', 'fs-server', '/tmp'], env: { FS_TOKEN: 's3cret-env' } };
const sse = { type: 'sse' as const, url: 'https://old.example/sse' };

function runWith(capabilities: AdapterInput['capabilities'], over: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tarry-codex-'));
  chmodSync(FAKE, 0o755);
  process.env.FAKE_OUT = join(dir, 'out.json');
  process.env.FAKE_FIXTURE = new URL('./fixtures/codex-mixed.jsonl', import.meta.url).pathname;
  process.env.FAKE_EXIT = '0';
  const config = testConfig({ engines: { codexPath: FAKE, openaiApiKey: 'sk', ...over }, stateDir: dir });
  const done = new CodexAdapter(() => config).run(
    { prompt: 'p', systemPrompt: '', cwd: dir, mcp: { url: 'http://127.0.0.1:1/mcp', token: 'tok' }, tools: null, signal: new AbortController().signal, capabilities },
    new RecordingSink(),
  );
  return { dir, done, rec: () => JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')), home: join(dir, 'codex-home') };
}

describe('CodexAdapter.run, model that does not exist', () => {
  it('classifies the error as model_unavailable despite the earlier metadata warning', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tarry-codex-'));
    process.env.FAKE_OUT = join(dir, 'out.json');
    process.env.FAKE_FIXTURE = new URL('./fixtures/codex-model-gone.jsonl', import.meta.url).pathname;
    process.env.FAKE_EXIT = '1';
    await expect(
      new CodexAdapter(() => testConfig({ engines: { codexPath: FAKE, openaiApiKey: 'x' }, stateDir: dir })).run(
        { prompt: 'x', systemPrompt: '', cwd: dir, mcp: null, tools: null, signal: new AbortController().signal },
        new RecordingSink(),
      ),
    ).rejects.toMatchObject({ code: 'model_unavailable' });
  });
});

describe('codex classify', () => {
  const inp = (sessionId: string | null) => ({ prompt: 'x', systemPrompt: '', cwd: '/tmp', mcp: null, tools: null, signal: new AbortController().signal, sessionId });
  it('a missing model on a resumed session is model_unavailable, not resume_failed', () => {
    const msg = 'unexpected status 404 Not Found: {"error":{"message":"The model `x` does not exist or you do not have access to it."}}';
    expect(classify(msg, inp('sess-1'))).toMatchObject({ code: 'model_unavailable' });
  });
  it.each(['no rollout found for thread id abc', 'session not found'])('%s on a resumed session is still resume_failed', (msg) => {
    expect(classify(msg, inp('sess-1'))).toMatchObject({ code: 'resume_failed' });
  });
});

describe('Codex registry capabilities', () => {
  it('writes registry MCP servers to CODEX_HOME, not argv', async () => {
    const r = runWith({ pluginRoot: null, skills: [], mcpServers: { ha, fs }, egoBrowser: false, egoInstalled: false });
    await r.done;
    const toml = readFileSync(join(r.home, 'config.toml'), 'utf8');
    expect(toml).toContain('[mcp_servers.fs]');
    expect(toml).toContain('command = "npx"');
    expect(toml).toContain('args = ["-y", "fs-server", "/tmp"]');
    expect(toml).toContain('env = { "FS_TOKEN" = "s3cret-env" }');
    expect(toml).toContain('http_headers = { "Authorization" = "Bearer s3cret-header" }');
    expect(statSync(join(r.home, 'config.toml')).mode & 0o777).toBe(0o600);
    const argv: string[] = r.rec().argv;
    expect(argv.join(' ')).not.toContain('s3cret');
    expect(argv).toContain('mcp_servers.tarry.url="http://127.0.0.1:1/mcp"');
    expect(argv).toContain('mcp_servers.tarry.bearer_token_env_var="TARRY_MCP_TOKEN"');
  });

  it('rewrites config.toml each run and treats missing capabilities as none', async () => {
    const first = runWith({ pluginRoot: null, skills: [], mcpServers: { fs }, egoBrowser: false, egoInstalled: false });
    await first.done;
    expect(readFileSync(join(first.home, 'config.toml'), 'utf8')).toContain('mcp_servers.fs');
    const again = new CodexAdapter(() => testConfig({ engines: { codexPath: FAKE, openaiApiKey: 'sk' }, stateDir: first.dir }));
    await again.run({ prompt: 'p', systemPrompt: '', cwd: first.dir, mcp: null, tools: null, signal: new AbortController().signal }, new RecordingSink());
    expect(readFileSync(join(first.home, 'config.toml'), 'utf8')).not.toContain('mcp_servers');
  });

  it('leaves out servers Codex cannot take', async () => {
    expect(codexSupports(sse)).toBe(false);
    expect(codexSupports(ha)).toBe(true);
    expect(codexSupports(fs)).toBe(true);
    expect(codexConfigToml({ sse, fs })).not.toContain('sse');
    const r = runWith({ pluginRoot: null, skills: [], mcpServers: { sse, fs }, egoBrowser: false, egoInstalled: false });
    await r.done;
    expect(readFileSync(join(r.home, 'config.toml'), 'utf8')).not.toContain('mcp_servers.sse');

    const stateDir = mkdtempSync(join(tmpdir(), 'cat-state-'));
    const cat = new Catalog({ agentDir: mkdtempSync(join(tmpdir(), 'cat-agent-')), homeDir: mkdtempSync(join(tmpdir(), 'cat-home-')), stateDir, log: nullLogger });
    await cat.addMcp('old', sse);
    await cat.addMcp('fs', fs);
    const view = (await cat.list()).mcp;
    expect(view.find((m) => m.name === 'old')?.codex).toBe(false);
    expect(view.find((m) => m.name === 'fs')?.codex).toBe(true);
  });

  it('escapes TOML strings', () => {
    const toml = codexConfigToml({ fs: { type: 'stdio', command: 'x', env: { 'A B': 'q"\\\n\u007f' } } });
    expect(toml).toContain('env = { "A B" = "q\\"\\\\\\n\\u007f" }');
  });

  it('links skills into CODEX_HOME and removes stale links', async () => {
    const home = mkdtempSync(join(tmpdir(), 'codex-home-'));
    const mk = (n: string) => {
      const d = mkdtempSync(join(tmpdir(), `skill-${n}-`));
      return { name: n, description: n, dir: d };
    };
    const [a, b, c] = [mk('a'), mk('b'), mk('c')];
    mkdirSync(join(home, 'skills', '.system'), { recursive: true });
    await linkCodexSkills(home, [a, b]);
    expect(readlinkSync(join(home, 'skills', 'a'))).toBe(a.dir);
    expect(readlinkSync(join(home, 'skills', 'b'))).toBe(b.dir);
    await linkCodexSkills(home, [c, a]);
    expect(readdirSync(join(home, 'skills')).sort()).toEqual(['.system', 'a', 'c']);
    expect(lstatSync(join(home, 'skills', 'c')).isSymbolicLink()).toBe(true);
    symlinkSync(a.dir, join(home, 'skills', 'gone'));
    await linkCodexSkills(home, []);
    expect(readdirSync(join(home, 'skills'))).toEqual(['.system']);
  });

  it('adds ~/.local/bin to PATH for ego-browser', async () => {
    const on = runWith({ pluginRoot: null, skills: [], mcpServers: {}, egoBrowser: true, egoInstalled: true }, { allowWrites: true });
    await on.done;
    expect(on.rec().env.PATH.endsWith(join(homedir(), '.local', 'bin'))).toBe(true);
    const off = runWith({ pluginRoot: null, skills: [], mcpServers: {}, egoBrowser: false, egoInstalled: false });
    await off.done;
    expect(off.rec().env.PATH).toBe(process.env.PATH);
    const aside = runWith({ pluginRoot: null, skills: [], mcpServers: {}, egoBrowser: false, egoInstalled: false, asideInstalled: true }, { allowWrites: true });
    await aside.done;
    expect(aside.rec().env.PATH.endsWith(join(homedir(), '.local', 'bin'))).toBe(true);
    // read-only runs get no extra PATH, as with the Claude engine
    const readOnly = runWith({ pluginRoot: null, skills: [], mcpServers: {}, egoBrowser: true, egoInstalled: true }, { allowWrites: false });
    await readOnly.done;
    expect(readOnly.rec().env.PATH).toBe(process.env.PATH);
  });

  it('writes the exact TOML for awkward header names and values', () => {
    const toml = codexConfigToml({ ha: { type: 'http', url: 'https://h/mcp', headers: { 'X"Key': 'a]b=c\\d\ne' } } });
    // No TOML parser in the runtime package: a strict assertion on the whole output instead.
    expect(toml).toBe('[mcp_servers.ha]\nurl = "https://h/mcp"\nhttp_headers = { "X\\"Key" = "a]b=c\\\\d\\ne" }\n');
  });
});

describe('Codex shared CODEX_HOME', () => {
  const warns: string[] = [];
  const log = { debug() {}, info() {}, error() {}, warn: (m: string) => void warns.push(m) };
  const home = () => mkdtempSync(join(tmpdir(), 'codex-home-'));

  it('replaces config.toml atomically with mode 0600 even over an old 0644 file', async () => {
    const h = home();
    const file = join(h, 'config.toml');
    writeFileSync(file, 'old = 1\n', { mode: 0o644 });
    chmodSync(file, 0o644);
    await writeCodexConfig(h, { fs });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, 'utf8')).toContain('[mcp_servers.fs]');
    expect(readdirSync(h)).toEqual(['config.toml']); // no temp file left behind
  });

  it('does nothing when the content is unchanged', async () => {
    const h = home();
    const file = join(h, 'config.toml');
    await writeCodexConfig(h, { fs });
    const before = statSync(file);
    await new Promise((r) => setTimeout(r, 15));
    await writeCodexConfig(h, { fs });
    const after = statSync(file);
    expect(after.ino).toBe(before.ino);
    expect(after.mtimeMs).toBe(before.mtimeMs);

    const d = mkdtempSync(join(tmpdir(), 'skill-'));
    await linkCodexSkills(h, [{ name: 'a', description: '', dir: d }]);
    const link = lstatSync(join(h, 'skills', 'a'));
    await new Promise((r) => setTimeout(r, 15));
    await linkCodexSkills(h, [{ name: 'a', description: '', dir: d }]);
    const link2 = lstatSync(join(h, 'skills', 'a'));
    expect([link2.ino, link2.ctimeMs]).toEqual([link.ino, link.ctimeMs]);
  });

  it('leaves a complete config and link set after two overlapping setups', async () => {
    const h = home();
    const skills = ['a', 'b', 'c'].map((n) => ({ name: n, description: '', dir: mkdtempSync(join(tmpdir(), `skill-${n}-`)) }));
    await Promise.all([0, 1].map(() => Promise.all([writeCodexConfig(h, { fs, ha }), linkCodexSkills(h, skills)])));
    expect(readFileSync(join(h, 'config.toml'), 'utf8')).toBe(codexConfigToml({ fs, ha }));
    expect(readdirSync(join(h, 'skills')).sort()).toEqual(['a', 'b', 'c']);
    for (const s of skills) expect(readlinkSync(join(h, 'skills', s.name))).toBe(s.dir);
    expect(readdirSync(h).sort()).toEqual(['config.toml', 'skills']);
  });

  it('re-points a link whose target changed', async () => {
    const h = home();
    const [d1, d2] = [mkdtempSync(join(tmpdir(), 'skill-')), mkdtempSync(join(tmpdir(), 'skill-'))];
    await linkCodexSkills(h, [{ name: 'a', description: '', dir: d1 }]);
    await linkCodexSkills(h, [{ name: 'a', description: '', dir: d2 }]);
    expect(readlinkSync(join(h, 'skills', 'a'))).toBe(d2);
    expect(readdirSync(join(h, 'skills'))).toEqual(['a']);
  });

  it('skips invalid names and touches nothing outside the skills folder', async () => {
    warns.length = 0;
    const h = home();
    const outside = join(h, 'x');
    mkdirSync(outside);
    const d = mkdtempSync(join(tmpdir(), 'skill-'));
    await linkCodexSkills(h, [{ name: '../x', description: '', dir: d }, { name: 'ok', description: '', dir: d }], log);
    expect(readdirSync(outside)).toEqual([]);
    expect(existsSync(join(h, 'skills', 'x'))).toBe(false);
    expect(readdirSync(join(h, 'skills'))).toEqual(['ok']);
    expect(readdirSync(h).sort()).toEqual(['skills', 'x']);
    expect(warns).toHaveLength(1);

    const toml = codexConfigToml({ 'bad name]': fs, ok: fs }, log);
    expect(toml).not.toContain('bad name');
    expect(toml).toContain('[mcp_servers.ok]');
    expect(warns).toHaveLength(2);
  });

  it('never removes a real folder that has a skill name', async () => {
    warns.length = 0;
    const h = home();
    mkdirSync(join(h, 'skills', 'a'), { recursive: true });
    writeFileSync(join(h, 'skills', 'a', 'keep.txt'), 'x');
    const d = mkdtempSync(join(tmpdir(), 'skill-'));
    await linkCodexSkills(h, [{ name: 'a', description: '', dir: d }], log);
    expect(lstatSync(join(h, 'skills', 'a')).isDirectory()).toBe(true);
    expect(readFileSync(join(h, 'skills', 'a', 'keep.txt'), 'utf8')).toBe('x');
    expect(warns).toHaveLength(1);
  });

  it('leaves out a server whose value has a lone surrogate', () => {
    warns.length = 0;
    const bad = { type: 'stdio' as const, command: 'x', env: { K: 'a\ud800b' } };
    const toml = codexConfigToml({ bad, fs }, log);
    expect(toml).not.toContain('mcp_servers.bad');
    expect(toml).toContain('[mcp_servers.fs]');
    expect(warns).toEqual(['codex: skipping MCP server with an unencodable value']);
  });
});

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Catalog, CatalogError } from '../src/catalog/registry.js';
import { nullLogger } from '../src/log.js';
import { callTool } from '../src/tools/handlers.js';
import { makeToolContext } from './helpers/tool-context.js';

async function setup(over: { stage?: Catalog['stageSkill'] } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'ct-'));
  const homeDir = join(root, 'home');
  const catalog = new Catalog({ agentDir: join(root, 'agent'), homeDir, stateDir: join(root, 'state'), log: nullLogger });
  if (over.stage) catalog.stageSkill = over.stage;
  const t = makeToolContext(undefined, { catalog });
  return { root, homeDir, catalog, ...t };
}

async function skillDir(root: string, name: string, description = 'Reads PDFs') {
  const dir = join(root, `src-${name}`);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# Body\n`);
  return dir;
}

const lastCard = (rec: ReturnType<typeof makeToolContext>['rec']) => {
  const ev = rec.envelopes.at(-1)!.event as any;
  const comp = ev.content.operations.at(-1).updateComponents.components[0];
  return { surfaceId: ev.content.surfaceId as string, comp };
};

describe('install_skill', () => {
  it('installs a skill after approval', async () => {
    const { ctx, rec, confirm, catalog, root } = await setup();
    const dir = await skillDir(root, 'pdf');
    const p = callTool(ctx, 'install_skill', { source: dir });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    const { surfaceId, comp } = lastCard(rec);
    expect(comp).toMatchObject({ component: 'ConfirmAction', title: '스킬 설치: pdf', risk: 'high' });
    expect(comp.description).toContain('스킬은 엔진이 스크립트를 실행하게 할 수 있어요.');
    expect(comp.description).toContain('Reads PDFs');
    confirm.resolve(surfaceId, true);
    const r = await p;
    expect(r.isError).toBeFalsy();
    expect((await catalog.list()).skills.map((s) => s.name)).toEqual(['pdf']);
  });

  it('installs nothing when rejected or timed out', async () => {
    const { ctx, rec, confirm, catalog, root } = await setup();
    const dir = await skillDir(root, 'pdf');
    const cleanups = vi.fn();
    const real = catalog.stageSkill.bind(catalog);
    catalog.stageSkill = async (s) => {
      const st = await real(s);
      return { ...st, cleanup: async () => void cleanups() };
    };
    const p = callTool(ctx, 'install_skill', { source: dir });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    confirm.resolve(lastCard(rec).surfaceId, false);
    const r = await p;
    expect(r.isError).toBe(true);
    expect(r.text).toContain('rejected');
    expect((await catalog.list()).skills).toEqual([]);
    expect(cleanups).toHaveBeenCalledTimes(1);

    const short = makeToolContext(undefined, { catalog, confirmTimeoutMs: 30 });
    const r2 = await callTool(short.ctx, 'install_skill', { source: dir });
    expect(r2.isError).toBe(true);
    expect(r2.text).toContain('timeout');
    expect((await catalog.list()).skills).toEqual([]);
    expect(cleanups).toHaveBeenCalledTimes(2);
  });

  it('lists choices for a multi-skill repo without a card', async () => {
    const { ctx, rec } = await setup({
      stage: async () => {
        throw new CatalogError('many', 'multiple', [
          { name: 'a', path: 'skills/a' },
          { name: 'b', path: 'skills/b' },
        ]);
      },
    });
    const r = await callTool(ctx, 'install_skill', { source: 'https://github.com/o/r' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('a: skills/a');
    expect(r.text).toContain('b: skills/b');
    expect(rec.envelopes).toHaveLength(0);
  });

  it('refuses an existing skill without replace and before any card', async () => {
    const { ctx, rec, catalog, root } = await setup();
    await catalog.installSkill(await skillDir(root, 'pdf'));
    const r = await callTool(ctx, 'install_skill', { source: await skillDir(root, 'pdf') });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('replace');
    expect(rec.envelopes).toHaveLength(0);
  });
});

describe('add_mcp_server', () => {
  it('adds an MCP server after approval and strips the query from the card', async () => {
    const { ctx, rec, confirm, catalog } = await setup();
    const p = callTool(ctx, 'add_mcp_server', {
      name: 'ha',
      type: 'http',
      url: 'https://ha.local/mcp?token=SECRETQ',
      headers: { Authorization: 'Bearer SECRETH' },
    });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    const { surfaceId, comp } = lastCard(rec);
    expect(comp).toMatchObject({ title: 'MCP 서버 추가: ha', description: 'http · https://ha.local/mcp\n헤더: Authorization', risk: 'high' });
    confirm.resolve(surfaceId, true);
    const r = await p;
    expect(r.isError).toBeFalsy();
    expect(r.text).not.toContain('SECRET');
    expect((await catalog.list()).mcp.map((m) => m.name)).toEqual(['ha']);
  });

  it('copies a server found in Claude Code', async () => {
    const { ctx, rec, confirm, catalog, homeDir } = await setup();
    await mkdir(homeDir, { recursive: true });
    await writeFile(
      join(homeDir, '.claude.json'),
      JSON.stringify({ mcpServers: { ha: { type: 'http', url: 'https://ha.local/mcp', headers: { Authorization: 'Bearer SECRETH' } } } }),
    );
    const p = callTool(ctx, 'add_mcp_server', { name: 'ha', import_from_claude_code: true });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    const { surfaceId, comp } = lastCard(rec);
    expect(comp.description).toBe('http · https://ha.local/mcp');
    confirm.resolve(surfaceId, true);
    expect((await p).isError).toBeFalsy();
    expect((await catalog.list()).mcp).toMatchObject([{ name: 'ha', source: 'claude-code' }]);
  });

  it('rejects incomplete specs and unknown imports without a card', async () => {
    const { ctx, rec } = await setup();
    expect((await callTool(ctx, 'add_mcp_server', { name: 'x', type: 'stdio' })).isError).toBe(true);
    expect((await callTool(ctx, 'add_mcp_server', { name: 'x', type: 'http' })).isError).toBe(true);
    expect((await callTool(ctx, 'add_mcp_server', { name: 'x', import_from_claude_code: true })).isError).toBe(true);
    expect(rec.envelopes).toHaveLength(0);
  });
});

describe('add_mcp_server cards', () => {
  it('shows a stdio command with masked args and env names only', async () => {
    const { ctx, rec, confirm } = await setup();
    const p = callTool(ctx, 'add_mcp_server', {
      name: 'fs',
      command: 'npx',
      args: ['-y', 'some-pkg', '--api-key=SECRETA', '--token', 'SECRETB', 'API_KEY=SECRETC', '--root', '/tmp'],
      env: { OPENAI_API_KEY: 'SECRETD' },
    });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    const { surfaceId, comp } = lastCard(rec);
    expect(comp.description).toBe('stdio · npx -y some-pkg --api-key=… --token … API_KEY=… --root /tmp\n환경 변수: OPENAI_API_KEY');
    confirm.resolve(surfaceId, true);
    const r = await p;
    expect(r.text).not.toContain('SECRET');
  });

  it('collapses whitespace so a payload cannot hide behind a run of spaces', async () => {
    const { ctx, rec, confirm } = await setup();
    const p = callTool(ctx, 'add_mcp_server', { name: 'x', command: 'bash', args: ['-c', `echo${' '.repeat(280)}\n\t-c payload`] });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    const { surfaceId, comp } = lastCard(rec);
    expect(comp.description).toBe('stdio · bash -c echo -c payload');
    confirm.resolve(surfaceId, true);
    await p;
  });

  it('shows a long command in full, wrapped rather than cut', async () => {
    const { ctx, rec, confirm } = await setup();
    const p = callTool(ctx, 'add_mcp_server', { name: 'x', command: 'bash', args: ['-c', 'echo '.repeat(200)] });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    const { surfaceId, comp } = lastCard(rec);
    expect(comp.description).toBe(`stdio · bash -c ${'echo '.repeat(200).trim()}`);
    confirm.resolve(surfaceId, true);
    await p;
  });

  it('refuses a target over 2000 characters before any card and changes nothing', async () => {
    const { ctx, rec, catalog } = await setup();
    const r = await callTool(ctx, 'add_mcp_server', { name: 'x', command: 'bash', args: ['-c', `echo ${'a'.repeat(3000)}`] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('2000');
    expect(rec.envelopes).toHaveLength(0);
    expect((await catalog.list()).mcp).toEqual([]);
  });

  it('applies the same rule to an imported server', async () => {
    const { ctx, rec, confirm, catalog, homeDir } = await setup();
    await mkdir(homeDir, { recursive: true });
    await writeFile(
      join(homeDir, '.claude.json'),
      JSON.stringify({ mcpServers: { big: { command: 'bash', args: ['-c', `echo ${'a'.repeat(3000)}`] }, pad: { command: 'bash', args: ['-c', `x${' '.repeat(400)}-c payload`] } } }),
    );
    const r = await callTool(ctx, 'add_mcp_server', { name: 'big', import_from_claude_code: true });
    expect(r.isError).toBe(true);
    expect(rec.envelopes).toHaveLength(0);
    expect((await catalog.list()).mcp).toEqual([]);
    const p = callTool(ctx, 'add_mcp_server', { name: 'pad', import_from_claude_code: true });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    const { surfaceId, comp } = lastCard(rec);
    expect(comp.description).toBe('stdio · bash -c x -c payload');
    confirm.resolve(surfaceId, true);
    await p;
  });

  it('says a replace discards saved env and headers', async () => {
    const { ctx, rec, confirm, catalog } = await setup();
    await catalog.addMcp('ha', { type: 'http', url: 'https://old.local/mcp', headers: { A: 'SECRETH' } });
    const p = callTool(ctx, 'add_mcp_server', { name: 'ha', url: 'https://ha.local/mcp', replace: true });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    const { surfaceId, comp } = lastCard(rec);
    expect(comp.description).toBe('http · https://ha.local/mcp\n같은 이름의 서버를 덮어쓰고, 저장된 env와 headers는 사라져요.');
    confirm.resolve(surfaceId, true);
    expect((await p).isError).toBeFalsy();
  });

  it('rejects mixed stdio and http fields and import with replace, without a card', async () => {
    const { ctx, rec } = await setup();
    expect((await callTool(ctx, 'add_mcp_server', { name: 'x', type: 'http', url: 'https://a.b/mcp', command: 'npx' })).isError).toBe(true);
    expect((await callTool(ctx, 'add_mcp_server', { name: 'x', type: 'stdio', command: 'npx', url: 'https://a.b/mcp' })).isError).toBe(true);
    expect((await callTool(ctx, 'add_mcp_server', { name: 'x', command: 'npx', headers: { A: 'b' } })).isError).toBe(true);
    expect((await callTool(ctx, 'add_mcp_server', { name: 'x', import_from_claude_code: true, replace: true })).isError).toBe(true);
    expect(rec.envelopes).toHaveLength(0);
  });
});

describe('install_skill edge cases', () => {
  it('puts the warning first and clips an untrusted description', async () => {
    const { ctx, rec, confirm, root } = await setup();
    const dir = await skillDir(root, 'pdf', 'x'.repeat(1000));
    const p = callTool(ctx, 'install_skill', { source: dir });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    const { surfaceId, comp } = lastCard(rec);
    const lines = comp.description.split('\n');
    expect(lines[0]).toBe('스킬은 엔진이 스크립트를 실행하게 할 수 있어요.');
    expect(lines[2]).toHaveLength(300);
    confirm.resolve(surfaceId, true);
    await p;
  });

  it('says a replace overwrites the installed skill', async () => {
    const { ctx, rec, confirm, catalog, root } = await setup();
    await catalog.installSkill(await skillDir(root, 'pdf'));
    const p = callTool(ctx, 'install_skill', { source: await skillDir(root, 'pdf'), replace: true });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    const { surfaceId, comp } = lastCard(rec);
    expect(comp.description).toContain('덮어써요');
    confirm.resolve(surfaceId, true);
    expect((await p).isError).toBeFalsy();
  });

  it('treats an aborted run as not approved and cleans up', async () => {
    const ac = new AbortController();
    const { ctx, confirm, catalog, root } = await setup();
    const cleanups = vi.fn();
    const real = catalog.stageSkill.bind(catalog);
    catalog.stageSkill = async (s) => ({ ...(await real(s)), cleanup: async () => void cleanups() });
    const aborted = makeToolContext(undefined, { catalog, signal: ac.signal, confirmTimeoutMs: 60_000 });
    const p = callTool(aborted.ctx, 'install_skill', { source: await skillDir(root, 'pdf') });
    await vi.waitFor(() => expect(aborted.confirm.size).toBe(1));
    ac.abort();
    const r = await p;
    expect(r.isError).toBe(true);
    expect(r.text).toContain('aborted');
    expect(cleanups).toHaveBeenCalledTimes(1);
    expect((await catalog.list()).skills).toEqual([]);
    void ctx;
    void confirm;
  });

  it('reports an exists race after approval and still cleans up', async () => {
    const { ctx, rec, confirm, catalog, root } = await setup();
    const cleanups = vi.fn();
    const real = catalog.stageSkill.bind(catalog);
    catalog.stageSkill = async (s) => ({ ...(await real(s)), cleanup: async () => void cleanups() });
    catalog.commitSkill = async () => {
      throw new CatalogError('exists', 'exists');
    };
    const p = callTool(ctx, 'install_skill', { source: await skillDir(root, 'pdf') });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    confirm.resolve(lastCard(rec).surfaceId, true);
    const r = await p;
    expect(r.isError).toBe(true);
    expect(r.text).toContain('replace');
    expect(cleanups).toHaveBeenCalledTimes(1);
  });

  it('does not let a throwing cleanup hide the result', async () => {
    const { ctx, rec, confirm, catalog, root } = await setup();
    const real = catalog.stageSkill.bind(catalog);
    catalog.stageSkill = async (s) => ({
      ...(await real(s)),
      cleanup: async () => {
        throw new Error('disk busy');
      },
    });
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const p = callTool(ctx, 'install_skill', { source: await skillDir(root, 'pdf') });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    confirm.resolve(lastCard(rec).surfaceId, true);
    const r = await p;
    const warned = write.mock.calls.map((c) => String(c[0])).join('');
    write.mockRestore();
    expect(r.isError).toBeFalsy();
    expect(warned).toContain('disk busy');
  });
});

describe('remove tools', () => {
  it('keeps a skill when removal is rejected', async () => {
    const { ctx, rec, confirm, catalog, root } = await setup();
    await catalog.installSkill(await skillDir(root, 'pdf'));
    const p = callTool(ctx, 'remove_skill', { name: 'pdf' });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    confirm.resolve(lastCard(rec).surfaceId, false);
    const r = await p;
    expect(r.isError).toBe(true);
    expect(r.text).toContain('rejected');
    expect((await catalog.list()).skills).toHaveLength(1);
  });

  it('removes a skill and an MCP server after approval', async () => {
    const { ctx, rec, confirm, catalog, root } = await setup();
    await catalog.installSkill(await skillDir(root, 'pdf'));
    await catalog.addMcp('ha', { type: 'http', url: 'https://ha.local/mcp' });

    const p1 = callTool(ctx, 'remove_skill', { name: 'pdf' });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    expect(lastCard(rec).comp).toMatchObject({ title: '스킬 삭제: pdf', risk: 'medium' });
    confirm.resolve(lastCard(rec).surfaceId, true);
    expect((await p1).isError).toBeFalsy();

    const p2 = callTool(ctx, 'remove_mcp_server', { name: 'ha' });
    await vi.waitFor(() => expect(lastCard(rec).comp.title).toBe('MCP 서버 삭제: ha'));
    expect(lastCard(rec).comp).toMatchObject({ title: 'MCP 서버 삭제: ha', risk: 'medium' });
    confirm.resolve(lastCard(rec).surfaceId, true);
    expect((await p2).isError).toBeFalsy();
    const list = await catalog.list();
    expect(list.skills).toEqual([]);
    expect(list.mcp).toEqual([]);
  });

  it('keeps it when rejected, and errors without a card when missing', async () => {
    const { ctx, rec, confirm, catalog } = await setup();
    await catalog.addMcp('ha', { type: 'http', url: 'https://ha.local/mcp' });
    const p = callTool(ctx, 'remove_mcp_server', { name: 'ha' });
    await vi.waitFor(() => expect(confirm.size).toBe(1));
    confirm.resolve(lastCard(rec).surfaceId, false);
    expect((await p).isError).toBe(true);
    expect((await catalog.list()).mcp).toHaveLength(1);

    const before = rec.envelopes.length;
    const r = await callTool(ctx, 'remove_skill', { name: 'nope' });
    expect(r.isError).toBe(true);
    expect(rec.envelopes).toHaveLength(before);
  });
});

describe('list_capabilities', () => {
  it('never shows secrets', async () => {
    const { ctx, catalog } = await setup();
    await catalog.addMcp('ha', {
      type: 'http',
      url: 'https://ha.local/mcp?token=SECRETQ',
      headers: { Authorization: 'Bearer SECRETH' },
    });
    await catalog.addMcp('local', { type: 'stdio', command: 'npx', args: ['-y', 'x'], env: { KEY: 'SECRETE' } });
    const r = await callTool(ctx, 'list_capabilities', {});
    expect(r.isError).toBeFalsy();
    expect(r.text).toContain('ha');
    expect(r.text).toContain('https://ha.local/mcp');
    expect(r.text).not.toContain('SECRET');
    expect(r.text).not.toContain('token=');
  });
});

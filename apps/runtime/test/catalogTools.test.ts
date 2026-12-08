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
    expect(comp).toMatchObject({ title: 'MCP 서버 추가: ha', description: 'http · https://ha.local/mcp', risk: 'high' });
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
    expect(comp.description).toContain('http');
    expect(comp.description).not.toContain('SECRET');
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

describe('remove tools', () => {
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

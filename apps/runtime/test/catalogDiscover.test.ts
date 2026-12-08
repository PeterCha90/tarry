import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Catalog } from '../src/catalog/registry.js';
import { nullLogger } from '../src/log.js';

let agentDir: string;
let homeDir: string;
let cat: Catalog;

beforeEach(async () => {
  agentDir = await mkdtemp(join(tmpdir(), 'disc-agent-'));
  homeDir = await mkdtemp(join(tmpdir(), 'disc-home-'));
  const stateDir = await mkdtemp(join(tmpdir(), 'disc-state-'));
  cat = new Catalog({ agentDir, homeDir, stateDir, log: nullLogger, pathEnv: '' });
});

async function skillAt(root: string, name: string, description = 'Does a thing'): Promise<string> {
  const dir = join(homeDir, root, name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# Body\n`);
  return dir;
}

async function claudeJson(servers: unknown): Promise<void> {
  await writeFile(
    join(homeDir, '.claude.json'),
    JSON.stringify({ mcpServers: servers, projects: { '/p': { mcpServers: { proj: { command: 'x' } } } } }),
  );
}

const mcpFixture = {
  ha: { type: 'http', url: 'https://ha.local/mcp', headers: { Authorization: 'Bearer s3cret' } },
  fs: { command: 'npx', args: ['-y', 'fs'], env: { K: 'v' } },
  lin: { type: 'http', url: 'https://mcp.linear.app/mcp', oauth: { clientId: 'x' } },
};

describe('found items', () => {
  it("finds skills in other agents' folders", async () => {
    await skillAt('.claude/skills', 'a');
    await skillAt('.agents/skills', 'b');
    await mkdir(join(homeDir, '.claude/skills/nofile'), { recursive: true });
    await skillAt('.codex/skills', 'taken');
    await cat.installSkill(await skillAt('.codex/skills', 'taken'));
    const { found } = await cat.list();
    expect(found.skills.map((s) => [s.name, s.from])).toEqual([
      ['a', 'claude-code'],
      ['b', 'agents'],
    ]);
  });

  it('finds user MCP servers in ~/.claude.json', async () => {
    await claudeJson(mcpFixture);
    const { found } = await cat.list();
    expect(found.mcp).toEqual([
      { name: 'fs', type: 'stdio', from: 'claude-code' },
      { name: 'ha', type: 'http', from: 'claude-code' },
    ]);
    await writeFile(join(homeDir, '.claude.json'), '{not json');
    expect((await cat.list()).found.mcp).toEqual([]);
    await mkdir(join(homeDir, 'empty'));
    const other = new Catalog({ agentDir, homeDir: join(homeDir, 'empty'), stateDir: homeDir, log: nullLogger });
    expect((await other.list()).found.mcp).toEqual([]);
  });

  it('imports a found skill as a copy', async () => {
    const dir = await skillAt('.claude/skills', 'a');
    const view = await cat.importFound('skill', 'a');
    expect(view).toMatchObject({ name: 'a', source: 'claude-code', enabled: true });
    await writeFile(join(dir, 'SKILL.md'), '---\nname: a\ndescription: changed\n---\n');
    expect(await readFile(join(cat.skillDir('a'), 'SKILL.md'), 'utf8')).toContain('Does a thing');
    expect((await cat.list()).found.skills).toEqual([]);
  });

  it('imports a found MCP server with its headers', async () => {
    await claudeJson(mcpFixture);
    await cat.importFound('mcp', 'ha');
    expect((await cat.list()).mcp).toMatchObject([{ name: 'ha', source: 'claude-code', type: 'http' }]);
    const file = JSON.parse(await readFile(join(agentDir, 'registry.json'), 'utf8'));
    expect(file.mcp.ha.headers).toEqual({ Authorization: 'Bearer s3cret' });
  });

  it('rejects importing something that is not found', async () => {
    await expect(cat.importFound('skill', 'nope')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('ego-browser', () => {
  async function installEgo(): Promise<string> {
    await mkdir(join(homeDir, '.local/bin'), { recursive: true });
    await writeFile(join(homeDir, '.local/bin/ego-browser'), '#!/bin/sh\n');
    await chmod(join(homeDir, '.local/bin/ego-browser'), 0o755);
    const dir = join(homeDir, '.local/share/ego/ego-skills');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'SKILL.md'), '---\nname: ego-browser\ndescription: Browse\n---\n');
    return dir;
  }

  it('auto-enables ego-browser', async () => {
    const dir = await installEgo();
    expect((await cat.list()).skills).toMatchObject([{ name: 'ego-browser', source: 'ego', enabled: true, origin: dir }]);
    expect(cat.skillDir('ego-browser')).toBe(dir);
    expect((await cat.list()).skills[0]).toMatchObject({ description: 'Browse' });
    expect((await cat.list()).skills[0]?.missing).toBeUndefined();
    const fresh = new Catalog({ agentDir, homeDir, stateDir: homeDir, log: nullLogger, pathEnv: '' });
    await fresh.list();
    expect(fresh.skillDir('ego-browser')).toBe(dir);
    await fresh.removeSkill('ego-browser');
    expect(await readFile(join(dir, 'SKILL.md'), 'utf8')).toContain('Browse');
    await cat.list();
    await cat.setEnabled('skill', 'ego-browser', false);
    expect((await cat.list()).skills[0]).toMatchObject({ enabled: false });
  });

  it('adds nothing without the command', async () => {
    await mkdir(join(homeDir, '.local/share/ego/ego-skills'), { recursive: true });
    await writeFile(join(homeDir, '.local/share/ego/ego-skills/SKILL.md'), '---\nname: ego-browser\ndescription: x\n---\n');
    expect((await cat.list()).skills).toEqual([]);
  });

  it('finds the command on PATH and marks a vanished folder missing', async () => {
    const bin = await mkdtemp(join(tmpdir(), 'disc-bin-'));
    await writeFile(join(bin, 'ego-browser'), '#!/bin/sh\n');
    await chmod(join(bin, 'ego-browser'), 0o755);
    const dir = join(homeDir, '.local/share/ego/ego-skills');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'SKILL.md'), '---\nname: ego-browser\ndescription: x\n---\n');
    const c = new Catalog({ agentDir, homeDir, stateDir: homeDir, log: nullLogger, pathEnv: bin });
    expect((await c.list()).skills).toHaveLength(1);
    await (await import('node:fs/promises')).rm(dir, { recursive: true });
    expect((await c.list()).skills[0]).toMatchObject({ name: 'ego-browser', missing: true });
  });
});

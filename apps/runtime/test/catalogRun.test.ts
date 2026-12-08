import { lstat, mkdtemp, readFile, readlink, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Catalog } from '../src/catalog/registry.js';
import { nullLogger } from '../src/log.js';

let agentDir: string;
let stateDir: string;
let cat: Catalog;

beforeEach(async () => {
  agentDir = await mkdtemp(join(tmpdir(), 'run-agent-'));
  const homeDir = await mkdtemp(join(tmpdir(), 'run-home-'));
  stateDir = await mkdtemp(join(tmpdir(), 'run-state-'));
  cat = new Catalog({ agentDir, homeDir, stateDir, log: nullLogger, pathEnv: '' });
});

async function install(name: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'run-skill-'));
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Does ${name}\n---\n# Body\n`);
  await cat.installSkill(dir);
}

describe('Catalog.prepareRun', () => {
  it('builds the plugin root from enabled skills', async () => {
    await install('a');
    await install('b');
    await cat.setEnabled('skill', 'b', false);
    const run = await cat.prepareRun();
    const root = run.pluginRoot!;
    expect(JSON.parse(await readFile(join(root, '.claude-plugin', 'plugin.json'), 'utf8'))).toEqual({ name: 'tarry-skills' });
    expect((await lstat(join(root, 'skills', 'a'))).isSymbolicLink()).toBe(true);
    expect(await readlink(join(root, 'skills', 'a'))).toBe(cat.skillDir('a'));
    await expect(lstat(join(root, 'skills', 'b'))).rejects.toThrow();
    expect(run.skills).toEqual([{ name: 'a', description: 'Does a', dir: cat.skillDir('a') }]);
    expect((await cat.prepareRun()).pluginRoot).toBe(root);
  });

  it('removes superseded plugin roots once a new one is built', async () => {
    await install('a');
    const first = (await cat.prepareRun()).pluginRoot!;
    await install('b');
    const second = (await cat.prepareRun()).pluginRoot!;
    expect(second).not.toBe(first);
    await expect(lstat(first)).rejects.toThrow();
  });

  it('no skills means no plugin root', async () => {
    await install('a');
    await cat.setEnabled('skill', 'a', false);
    expect(await cat.prepareRun()).toMatchObject({ pluginRoot: null, skills: [], egoBrowser: false });
  });

  it('passes enabled MCP servers with their secrets', async () => {
    const spec = { type: 'http' as const, url: 'https://ha.local/mcp', headers: { Authorization: 'Bearer s3cret' } };
    await cat.addMcp('ha', spec);
    await cat.addMcp('fs', { type: 'stdio', command: 'npx' });
    await cat.setEnabled('mcp', 'fs', false);
    expect((await cat.prepareRun()).mcpServers).toEqual({ ha: spec });
  });

  it('skips a missing skill folder and marks it missing', async () => {
    await install('a');
    await rm(cat.skillDir('a'), { recursive: true });
    const run = await cat.prepareRun();
    expect(run).toMatchObject({ pluginRoot: null, skills: [] });
    expect((await cat.list()).skills.find((s) => s.name === 'a')?.missing).toBe(true);
  });

  it('reports ego-browser when it is enabled and present', async () => {
    const ego = await mkdtemp(join(tmpdir(), 'run-ego-'));
    await mkdir(ego, { recursive: true });
    await writeFile(join(ego, 'SKILL.md'), '---\nname: ego-browser\ndescription: Browser\n---\n');
    await writeFile(join(agentDir, 'registry.json'), JSON.stringify({ v: 1, skills: { 'ego-browser': { enabled: true, source: 'ego', origin: ego, installedAt: 'x' } }, mcp: {} }));
    expect((await cat.prepareRun()).egoBrowser).toBe(true);
  });
});

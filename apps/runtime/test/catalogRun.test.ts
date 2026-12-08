import { chmod, lstat, mkdtemp, readFile, readdir, readlink, rm, utimes, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildPluginRoot } from '../src/catalog/active.js';
import { Catalog } from '../src/catalog/registry.js';
import { nullLogger } from '../src/log.js';

let agentDir: string;
let stateDir: string;
let homeDir: string;
let cat: Catalog;

beforeEach(async () => {
  agentDir = await mkdtemp(join(tmpdir(), 'run-agent-'));
  homeDir = await mkdtemp(join(tmpdir(), 'run-home-'));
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

  it('no skills means no plugin root', async () => {
    await install('a');
    await cat.setEnabled('skill', 'a', false);
    expect(await cat.prepareRun()).toMatchObject({ pluginRoot: null, skills: [], egoBrowser: false, egoInstalled: false });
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

  it('reports ego lite as installed even while its skill is switched off', async () => {
    const bin = await mkdtemp(join(tmpdir(), 'run-bin-'));
    await writeFile(join(bin, 'ego-browser'), '#!/bin/sh\n');
    await chmod(join(bin, 'ego-browser'), 0o755);
    const egoDir = join(homeDir, '.local', 'share', 'ego', 'ego-skills');
    await mkdir(egoDir, { recursive: true });
    await writeFile(join(egoDir, 'SKILL.md'), '---\nname: ego-browser\ndescription: Browser\n---\n');
    const fresh = new Catalog({ agentDir, homeDir, stateDir, log: nullLogger, pathEnv: bin });
    await fresh.list();
    await fresh.setEnabled('skill', 'ego-browser', false);
    expect(await fresh.prepareRun()).toMatchObject({ egoBrowser: false, egoInstalled: true });
    const removed = new Catalog({ agentDir, homeDir, stateDir, log: nullLogger, pathEnv: bin });
    await removed.removeSkill('ego-browser');
    expect(await new Catalog({ agentDir, homeDir, stateDir, log: nullLogger, pathEnv: bin }).prepareRun()).toMatchObject({ egoBrowser: false, egoInstalled: true });
  });

  it('keeps a root an earlier run may still be using', async () => {
    await install('a');
    const first = (await cat.prepareRun()).pluginRoot!;
    await install('b');
    const second = (await cat.prepareRun()).pluginRoot!;
    expect(second).not.toBe(first);
    expect((await lstat(first)).isDirectory()).toBe(true);
  });

  it('removes superseded folders only after 24 hours', async () => {
    await install('a');
    const first = (await cat.prepareRun()).pluginRoot!;
    const old = new Date(Date.now() - 25 * 3600 * 1000);
    await utimes(first, old, old);
    const stale = join(stateDir, 'active-skills', '.tmp-dead');
    await mkdir(stale, { recursive: true });
    await utimes(stale, old, old);
    await install('b');
    const second = (await cat.prepareRun()).pluginRoot!;
    await expect(lstat(first)).rejects.toThrow();
    await expect(lstat(stale)).rejects.toThrow();
    expect((await lstat(second)).isDirectory()).toBe(true);
  });

  it('touches a reused root so one in use stays fresh', async () => {
    await install('a');
    const root = (await cat.prepareRun()).pluginRoot!;
    const old = new Date(Date.now() - 25 * 3600 * 1000);
    await utimes(root, old, old);
    await cat.prepareRun();
    expect(Date.now() - (await lstat(root)).mtimeMs).toBeLessThan(60_000);
  });

  it('still returns the new root when cleanup fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'run-skill-'));
    const warn = vi.fn();
    const base = join(stateDir, 'active-skills');
    const inner = join(base, 'oldhash', 'inner');
    await mkdir(inner, { recursive: true });
    await writeFile(join(inner, 'f'), 'x');
    const past = new Date(Date.now() - 25 * 3600 * 1000);
    await utimes(join(base, 'oldhash'), past, past);
    await chmod(inner, 0o500);
    try {
      const root = await buildPluginRoot(stateDir, [{ name: 'a', description: '', dir }], { warn } as never);
      expect((await lstat(root!)).isDirectory()).toBe(true);
      expect(warn).toHaveBeenCalledWith('could not remove old skill plugin folder', expect.objectContaining({ entry: 'oldhash' }));
    } finally {
      await chmod(inner, 0o700);
    }
  });

  it('detects ego lite without a prior list(), and not again for a dismissed one', async () => {
    const bin = await mkdtemp(join(tmpdir(), 'run-bin-'));
    await writeFile(join(bin, 'ego-browser'), '#!/bin/sh\n');
    await chmod(join(bin, 'ego-browser'), 0o755);
    const egoDir = join(homeDir, '.local', 'share', 'ego', 'ego-skills');
    await mkdir(egoDir, { recursive: true });
    await writeFile(join(egoDir, 'SKILL.md'), '---\nname: ego-browser\ndescription: Browser\n---\n');
    const fresh = new Catalog({ agentDir, homeDir, stateDir, log: nullLogger, pathEnv: bin });
    expect((await fresh.prepareRun()).egoBrowser).toBe(true);

    await fresh.removeSkill('ego-browser');
    const again = new Catalog({ agentDir, homeDir, stateDir, log: nullLogger, pathEnv: bin });
    expect((await again.prepareRun()).egoBrowser).toBe(false);
  });

  it('ignores a registry key that is not a valid skill name', async () => {
    await install('a');
    const reg = JSON.parse(await readFile(join(agentDir, 'registry.json'), 'utf8'));
    reg.skills['../x'] = { ...reg.skills.a };
    await writeFile(join(agentDir, 'registry.json'), JSON.stringify(reg));
    const run = await cat.prepareRun();
    expect(run.skills.map((s) => s.name)).toEqual(['a']);
    expect(await readdir(join(run.pluginRoot!, 'skills'))).toEqual(['a']);
    expect(await readdir(run.pluginRoot!)).not.toContain('x');
  });

  it('buildPluginRoot refuses a bad name itself', async () => {
    await expect(buildPluginRoot(stateDir, [{ name: '../x', description: '', dir: '/tmp' }])).rejects.toThrow(/Invalid skill name/);
  });

  it('skips a skill whose SKILL.md cannot be parsed', async () => {
    await install('a');
    await install('b');
    await writeFile(join(cat.skillDir('b'), 'SKILL.md'), 'no frontmatter at all');
    const run = await cat.prepareRun();
    expect(run.skills.map((s) => s.name)).toEqual(['a']);
  });
});

import { chmod, mkdir, mkdtemp, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Catalog, CatalogError } from '../src/catalog/registry.js';
import { parseSkillMd } from '../src/catalog/skillmd.js';
import { nullLogger } from '../src/log.js';

let agentDir: string;
let homeDir: string;
let stateDir: string;
let cat: Catalog;

beforeEach(async () => {
  agentDir = await mkdtemp(join(tmpdir(), 'cat-agent-'));
  homeDir = await mkdtemp(join(tmpdir(), 'cat-home-'));
  stateDir = await mkdtemp(join(tmpdir(), 'cat-state-'));
  cat = new Catalog({ agentDir, homeDir, stateDir, log: nullLogger });
});

async function skillFolder(name: string, description = 'Read PDFs'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'cat-skill-'));
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# Body\n`);
  return dir;
}

const registryPath = () => join(agentDir, 'registry.json');
const httpSpec = { type: 'http' as const, url: 'https://ha.local/mcp?x=1', headers: { Authorization: 'Bearer s3cret' } };

async function code(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return e instanceof CatalogError ? e.code : `other:${String(e)}`;
  }
  return undefined;
}

describe('parseSkillMd', () => {
  it('parses SKILL.md frontmatter', () => {
    expect(parseSkillMd('---\nname: pdf\ndescription: >\n  Read PDFs\n---\n# Body')).toEqual({
      name: 'pdf',
      description: 'Read PDFs',
      body: '# Body',
    });
    expect(() => parseSkillMd('---\ndescription: x\n---\n')).toThrow(CatalogError);
    expect(() => parseSkillMd('---\nname: x\n---\n')).toThrow(CatalogError);
    expect(() => parseSkillMd('no frontmatter')).toThrow(CatalogError);
    try {
      parseSkillMd('---\nname: x\n---\n');
    } catch (e) {
      expect((e as CatalogError).code).toBe('bad_skill');
    }
  });
});

describe('Catalog skills', () => {
  it('installs a skill from a local folder', async () => {
    const dir = await skillFolder('pdf');
    await cat.installSkill(dir);
    await stat(join(agentDir, 'skills', 'pdf', 'SKILL.md'));
    const view = await cat.list();
    expect(view.skills).toContainEqual(
      expect.objectContaining({ name: 'pdf', enabled: true, source: 'local', origin: dir }),
    );
    expect((await stat(registryPath())).mode & 0o777).toBe(0o600);
    expect(cat.skillDir('pdf')).toBe(join(agentDir, 'skills', 'pdf'));
  });

  it('rejects invalid and taken names', async () => {
    expect(await code(cat.installSkill(await skillFolder('My Skill')))).toBe('invalid_name');
    const dir = await skillFolder('pdf');
    await cat.installSkill(dir);
    await writeFile(join(agentDir, 'skills', 'pdf', 'old.txt'), 'old');
    expect(await code(cat.installSkill(dir))).toBe('exists');
    await cat.installSkill(dir, { replace: true });
    await expect(stat(join(agentDir, 'skills', 'pdf', 'old.txt'))).rejects.toThrow();
    await stat(join(agentDir, 'skills', 'pdf', 'SKILL.md'));
    expect((await readdir(join(agentDir, 'skills'))).sort()).toEqual(['pdf']);
  });

  it('failed install leaves nothing behind', async () => {
    const good = await skillFolder('pdf');
    await cat.installSkill(good);
    const before = await readFile(registryPath(), 'utf8');
    const bad = await mkdtemp(join(tmpdir(), 'cat-bad-'));
    await writeFile(join(bad, 'SKILL.md'), '---\nname: [oops\n---\n');
    expect(await code(cat.installSkill(bad))).toBe('bad_skill');
    expect(await code(cat.installSkill(good))).toBe('exists');
    expect(await readdir(join(agentDir, 'skills'))).toEqual(['pdf']);
    expect(await readFile(registryPath(), 'utf8')).toBe(before);
  });

  it('reserves the name of the built-in /mcp command', async () => {
    expect(await code(cat.installSkill(await skillFolder('mcp')))).toBe('reserved');
    expect(await readdir(join(agentDir, 'skills')).catch(() => [])).toEqual([]);
  });

  it('treats a non-skill source as bad_skill', async () => {
    expect(await code(cat.stageSkill(join(homeDir, 'nope')))).toBe('bad_skill');
  });

  it('lets an install queued behind a remove of the same name win', async () => {
    const dir = await skillFolder('pdf');
    await cat.installSkill(dir);
    await Promise.all([cat.removeSkill('pdf'), cat.installSkill(dir)]);
    await stat(join(agentDir, 'skills', 'pdf', 'SKILL.md'));
    expect((await cat.list()).skills.map((s) => s.name)).toEqual(['pdf']);
    expect(await readdir(join(agentDir, 'skills'))).toEqual(['pdf']);
  });

  it('removes a skill', async () => {
    await cat.installSkill(await skillFolder('pdf'));
    await cat.removeSkill('pdf');
    expect((await cat.list()).skills).toEqual([]);
    expect(await readdir(join(agentDir, 'skills'))).toEqual([]);
    expect(await code(cat.removeSkill('pdf'))).toBe('not_found');
  });
});

describe('Catalog MCP', () => {
  it('adds and removes MCP servers', async () => {
    await cat.addMcp('ha', httpSpec);
    const view = await cat.list();
    expect(view.mcp[0]).toEqual({
      name: 'ha',
      type: 'http',
      target: 'https://ha.local/mcp',
      enabled: true,
      source: 'manual',
      codex: true,
    });
    expect(JSON.stringify(view)).not.toContain('s3cret');
    expect(await code(cat.addMcp('tarry', httpSpec))).toBe('reserved');
    expect(await code(cat.removeMcp('nope'))).toBe('not_found');
    await cat.removeMcp('ha');
    expect((await cat.list()).mcp).toEqual([]);
  });

  it('rejects invalid and taken MCP names', async () => {
    expect(await code(cat.addMcp('Bad Name', httpSpec))).toBe('invalid_name');
    await cat.addMcp('ha', httpSpec);
    expect(await code(cat.addMcp('ha', httpSpec))).toBe('exists');
    await cat.addMcp('ha', { type: 'stdio', command: 'npx' }, { replace: true });
    expect((await cat.list()).mcp[0]).toMatchObject({ type: 'stdio', target: 'npx' });
  });
});

describe('Catalog state', () => {
  it('toggles enabled', async () => {
    await cat.installSkill(await skillFolder('pdf'));
    await cat.setEnabled('skill', 'pdf', false);
    expect((await cat.list()).skills[0]?.enabled).toBe(false);
    await cat.addMcp('ha', httpSpec);
    await cat.setEnabled('mcp', 'ha', false);
    expect((await cat.list()).mcp[0]?.enabled).toBe(false);
    expect(await code(cat.setEnabled('skill', 'nope', true))).toBe('not_found');
    expect(await code(cat.setEnabled('mcp', 'nope', true))).toBe('not_found');
  });

  it('recovers from a corrupted registry file', async () => {
    await mkdir(agentDir, { recursive: true });
    await writeFile(registryPath(), '{"v":1,"skills":');
    const view = await cat.list();
    expect(view.skills).toEqual([]);
    expect(view.mcp).toEqual([]);
    expect((await readdir(agentDir)).some((f) => /^registry\.json\.broken-/.test(f))).toBe(true);
    await cat.addMcp('ha', httpSpec);
    expect((await cat.list()).mcp).toHaveLength(1);
  });

  it('serializes concurrent changes', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => cat.addMcp(`s${i}`, httpSpec)));
    expect((await cat.list()).mcp.map((m) => m.name).sort()).toEqual(
      Array.from({ length: 10 }, (_, i) => `s${i}`).sort(),
    );
  });

  it('notifies on change', async () => {
    const cb = vi.fn();
    const off = cat.onChange(cb);
    await cat.addMcp('ha', httpSpec);
    expect(cb).toHaveBeenCalledTimes(1);
    await cat.addMcp('ha', httpSpec).catch(() => {});
    expect(cb).toHaveBeenCalledTimes(1);
    off();
    await cat.setEnabled('mcp', 'ha', false);
    expect(cb).toHaveBeenCalledTimes(1);
  });
});

describe('Catalog failure handling', () => {
  // A read-only agent folder makes the registry write fail while skills/ stays writable.
  const readOnly = async <T>(fn: () => Promise<T>): Promise<T> => {
    await chmod(agentDir, 0o500);
    try {
      return await fn();
    } finally {
      await chmod(agentDir, 0o700);
    }
  };

  it('rolls the skill folder back when the registry cannot be saved', async () => {
    await cat.installSkill(await skillFolder('pdf'));
    const before = await readFile(registryPath(), 'utf8');
    const other = await skillFolder('other');
    await readOnly(async () => {
      await expect(cat.installSkill(other)).rejects.toThrow();
    });
    expect(await readdir(join(agentDir, 'skills'))).toEqual(['pdf']);
    expect(await readFile(registryPath(), 'utf8')).toBe(before);
  });

  it('restores the old folder when a replace cannot be saved', async () => {
    const dir = await skillFolder('pdf');
    await cat.installSkill(dir);
    await writeFile(join(agentDir, 'skills', 'pdf', 'old.txt'), 'old');
    await readOnly(async () => {
      await expect(cat.installSkill(dir, { replace: true })).rejects.toThrow();
    });
    expect(await readdir(join(agentDir, 'skills'))).toEqual(['pdf']);
    await stat(join(agentDir, 'skills', 'pdf', 'old.txt'));
  });

  it('keeps the skill folder when removal cannot be saved', async () => {
    await cat.installSkill(await skillFolder('pdf'));
    await readOnly(async () => {
      await expect(cat.removeSkill('pdf')).rejects.toThrow();
    });
    await stat(join(agentDir, 'skills', 'pdf', 'SKILL.md'));
    expect((await cat.list()).skills.map((s) => s.name)).toEqual(['pdf']);
  });

  it('lists an empty registry even when the broken file cannot be moved', async () => {
    await writeFile(registryPath(), '{"v":1,"skills":');
    const view = await readOnly(() => cat.list());
    expect(view.skills).toEqual([]);
  });

  it('rejects a skill whose SKILL.md is a symlink', async () => {
    const real = await skillFolder('pdf');
    const dir = await mkdtemp(join(tmpdir(), 'cat-link-'));
    await symlink(join(real, 'SKILL.md'), join(dir, 'SKILL.md'));
    expect(await code(cat.installSkill(dir))).toBe('bad_skill');
    expect(await readdir(join(agentDir, 'skills'))).toEqual([]);
    expect((await cat.list()).skills).toEqual([]);
  });
});

describe('Catalog ego folder safety', () => {
  const readOnly = async <T>(fn: () => Promise<T>): Promise<T> => {
    await chmod(agentDir, 0o500);
    try {
      return await fn();
    } finally {
      await chmod(agentDir, 0o700);
    }
  };

  async function fakeEgo(): Promise<string> {
    const ego = join(homeDir, '.local', 'share', 'ego', 'ego-skills');
    await mkdir(join(ego, 'sub'), { recursive: true });
    await writeFile(join(ego, 'SKILL.md'), '---\nname: ego-browser\ndescription: Browser\n---\n');
    await writeFile(join(ego, 'sub', 'data.txt'), 'ego data');
    await mkdir(join(agentDir, 'skills'), { recursive: true });
    await writeFile(
      registryPath(),
      JSON.stringify({ v: 1, skills: { 'ego-browser': { enabled: true, source: 'ego', origin: ego, installedAt: 'x' } }, mcp: {} }),
    );
    return ego;
  }

  const untouched = async (ego: string) => {
    expect(await readFile(join(ego, 'sub', 'data.txt'), 'utf8')).toBe('ego data');
    expect(await readFile(join(ego, 'SKILL.md'), 'utf8')).toContain('Browser');
    expect((await readdir(join(homeDir, '.local', 'share', 'ego'))).sort()).toEqual(['ego-skills']);
  };

  it('replacing a skill named ego-browser never touches the ego folder', async () => {
    const ego = await fakeEgo();
    const dir = await skillFolder('ego-browser', 'Mine');
    await cat.installSkill(dir, { replace: true });
    await untouched(ego);
    await stat(join(agentDir, 'skills', 'ego-browser', 'SKILL.md'));
    expect(cat.skillDir('ego-browser')).toBe(join(agentDir, 'skills', 'ego-browser'));
    expect((await cat.list()).skills.find((s) => s.name === 'ego-browser')).toMatchObject({ source: 'local', description: 'Mine' });
  });

  it('a failed save leaves the ego folder and the agent folder as they were', async () => {
    const ego = await fakeEgo();
    const dir = await skillFolder('ego-browser', 'Mine');
    await readOnly(async () => {
      await expect(cat.installSkill(dir, { replace: true })).rejects.toThrow();
    });
    await untouched(ego);
    expect(await readdir(join(agentDir, 'skills'))).toEqual([]);
    expect(cat.skillDir('ego-browser')).toBe(ego);
  });
});

describe('Catalog local sources', () => {
  it('installs a skill reached through a symlink, but refuses a symlink inside it', async () => {
    const real = await skillFolder('pdf');
    const holder = await mkdtemp(join(tmpdir(), 'cat-holder-'));
    const link = join(holder, 'pdf-link');
    await symlink(real, link);
    await cat.installSkill(link);
    await stat(join(agentDir, 'skills', 'pdf', 'SKILL.md'));

    const inner = await skillFolder('inner');
    await symlink('/etc/hosts', join(inner, 'hosts'));
    await cat.installSkill(inner);
    expect((await readdir(join(agentDir, 'skills', 'inner'))).sort()).toEqual(['SKILL.md']);
  });

  it('refuses a local folder with too many entries', async () => {
    const dir = await skillFolder('big');
    await mkdir(join(dir, 'many'));
    await Promise.all(Array.from({ length: 5001 }, (_, i) => writeFile(join(dir, 'many', `f${i}`), '')));
    expect(await code(cat.installSkill(dir))).toBe('too_large');
    expect(await readdir(join(agentDir, 'skills')).catch(() => [])).toEqual([]);
  });
});

describe('Catalog registry log', () => {
  it('logs no content of a broken registry file', async () => {
    const warn = vi.fn();
    const logged = new Catalog({ agentDir, homeDir, stateDir, log: { ...nullLogger, warn } });
    await mkdir(agentDir, { recursive: true });
    await writeFile(registryPath(), '{"v":1,"skills": ghp_SECRETSECRET');
    await logged.list();
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET');
    expect(warn.mock.calls[0]![1]).toMatchObject({ moved: expect.stringContaining('registry.json.broken-') });
  });
});

describe('Catalog serialized step', () => {
  it('prepareRun does not wait for a slow skill copy', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const copying = new Promise<void>((r) => (started = r));
    const slow = new Catalog({
      agentDir,
      homeDir,
      stateDir,
      log: nullLogger,
      pathEnv: '',
      copyDir: async (from, to) => {
        started();
        await gate;
        await cp(from, to, { recursive: true });
      },
    });
    const install = slow.installSkill(await skillFolder('pdf'));
    await copying;
    const run = await Promise.race([slow.prepareRun(), new Promise<'blocked'>((r) => setTimeout(() => r('blocked'), 1500))]);
    expect(run).not.toBe('blocked');
    release();
    await install;
    expect((await slow.prepareRun()).skills.map((s) => s.name)).toEqual(['pdf']);
  });

  it('a failed copy leaves no temp folder', async () => {
    const failing = new Catalog({
      agentDir,
      homeDir,
      stateDir,
      log: nullLogger,
      copyDir: async () => {
        throw new Error('disk full');
      },
    });
    await expect(failing.installSkill(await skillFolder('pdf'))).rejects.toThrow('disk full');
    expect(await readdir(join(agentDir, 'skills'))).toEqual([]);
  });
});

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Catalog, CatalogError } from '../src/catalog/registry.js';
import { defaultDownload, parseGithubSource, tarballUrl } from '../src/catalog/github.js';
import { safeFetch } from '../src/net/fetch.js';
import { nullLogger } from '../src/log.js';

vi.mock('../src/net/fetch.js', () => ({ safeFetch: vi.fn() }));

const run = promisify(execFile);
let agentDir: string;
let stateDir: string;
let work: string;

function skillMd(name: string): string {
  return `---\nname: ${name}\ndescription: ${name} skill\n---\n# Body\n`;
}

/** Builds a tar.gz from files relative to a temp folder; `setup` may add symlinks first. */
async function archive(
  files: Record<string, string>,
  opts: { links?: Record<string, string>; cwdSub?: string; entries?: string[]; flags?: string[] } = {},
): Promise<Buffer> {
  const root = await mkdtemp(join(work, 'fx-'));
  for (const [p, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, p)), { recursive: true });
    await writeFile(join(root, p), text);
  }
  for (const [p, target] of Object.entries(opts.links ?? {})) {
    await mkdir(dirname(join(root, p)), { recursive: true });
    await symlink(target, join(root, p));
  }
  const out = join(work, `a-${Math.random().toString(36).slice(2)}.tgz`);
  const cwd = join(root, opts.cwdSub ?? '');
  await run('tar', ['-czf', out, ...(opts.flags ?? []), ...(opts.entries ?? ['.'])], { cwd });
  return readFile(out);
}

function catWith(buf: Buffer) {
  const download = vi.fn(async (_url: string) => buf);
  return { download, cat: new Catalog({ agentDir, homeDir: agentDir, stateDir, log: nullLogger, download }) };
}

async function code(p: Promise<unknown>): Promise<CatalogError | string> {
  try {
    await p;
  } catch (e) {
    return e instanceof CatalogError ? e : `other:${String(e)}`;
  }
  return 'no error';
}

beforeEach(async () => {
  agentDir = await mkdtemp(join(tmpdir(), 'gh-agent-'));
  stateDir = await mkdtemp(join(tmpdir(), 'gh-state-'));
  work = await mkdtemp(join(tmpdir(), 'gh-work-'));
  vi.mocked(safeFetch).mockReset();
});

describe('parseGithubSource', () => {
  it('parses GitHub sources', () => {
    expect(parseGithubSource('github.com/acme/skills')).toEqual({ owner: 'acme', repo: 'skills', ref: null, path: '' });
    expect(parseGithubSource('https://github.com/acme/skills/tree/main/pdf')).toEqual({
      owner: 'acme',
      repo: 'skills',
      ref: 'main',
      path: 'pdf',
    });
    expect(parseGithubSource('https://github.com/acme/skills.git')).toEqual({ owner: 'acme', repo: 'skills', ref: null, path: '' });
    expect(parseGithubSource('https://example.com/x')).toBeNull();
    expect(parseGithubSource('/Users/me/skill')).toBeNull();
    expect(parseGithubSource('https://github.com/acme')).toBeNull();
  });

  it('builds the codeload URL', () => {
    expect(tarballUrl({ owner: 'acme', repo: 'skills', ref: null })).toBe('https://codeload.github.com/acme/skills/tar.gz/HEAD');
    expect(tarballUrl({ owner: 'acme', repo: 'skills', ref: 'main' })).toBe('https://codeload.github.com/acme/skills/tar.gz/main');
  });
});

describe('install from GitHub', () => {
  it('installs one skill from a repo', async () => {
    const { cat, download } = catWith(await archive({ 'acme-skills-abc/SKILL.md': skillMd('pdf'), 'acme-skills-abc/ref.md': 'hi' }));
    const view = await cat.installSkill('github.com/acme/skills');
    expect(view).toMatchObject({ name: 'pdf', source: 'github', origin: 'github.com/acme/skills' });
    expect(download).toHaveBeenCalledWith('https://codeload.github.com/acme/skills/tar.gz/HEAD');
    expect(await readFile(join(agentDir, 'skills', 'pdf', 'ref.md'), 'utf8')).toBe('hi');
  });

  it('picks the folder named by the URL path', async () => {
    const buf = await archive({ 'r-1/skills/pdf/SKILL.md': skillMd('pdf'), 'r-1/skills/docx/SKILL.md': skillMd('docx') });
    const { cat, download } = catWith(buf);
    const view = await cat.installSkill('https://github.com/acme/skills/tree/main/skills/pdf');
    expect(view.name).toBe('pdf');
    expect(download).toHaveBeenCalledWith('https://codeload.github.com/acme/skills/tar.gz/main');
    expect(await readdir(join(agentDir, 'skills'))).toEqual(['pdf']);
  });

  it('lists choices when a repo holds several skills', async () => {
    const buf = await archive({ 'r-1/skills/pdf/SKILL.md': skillMd('pdf'), 'r-1/skills/docx/SKILL.md': skillMd('docx') });
    const { cat } = catWith(buf);
    const err = await code(cat.installSkill('github.com/acme/skills'));
    expect(err).toBeInstanceOf(CatalogError);
    expect((err as CatalogError).code).toBe('multiple');
    expect((err as CatalogError).details).toEqual([
      { name: 'docx', path: 'skills/docx' },
      { name: 'pdf', path: 'skills/pdf' },
    ]);
    await expect(readdir(join(agentDir, 'skills'))).rejects.toThrow();
  });

  it('reports a missing skill folder', async () => {
    const { cat } = catWith(await archive({ 'r-1/readme.md': 'x' }));
    expect(((await code(cat.installSkill('github.com/acme/skills'))) as CatalogError).code).toBe('bad_skill');
  });

  it('rejects archives that escape the folder', async () => {
    const link = catWith(await archive({ 'r-1/pdf/SKILL.md': skillMd('pdf') }, { links: { 'r-1/pdf/evil': '/etc' } }));
    expect(((await code(link.cat.installSkill('github.com/acme/skills'))) as CatalogError).code).toBe('unsafe_archive');

    const up = catWith(await archive({ 'r-1/pdf/SKILL.md': skillMd('pdf') }, { links: { 'r-1/pdf/up': '../../..' } }));
    expect(((await code(up.cat.installSkill('github.com/acme/skills'))) as CatalogError).code).toBe('unsafe_archive');

    const outside = join(work, 'outside-marker');
    const dotdot = await archive(
      { 'r-1/pdf/SKILL.md': skillMd('pdf'), 'sub/inner/placeholder': 'x', 'sub/outside-marker': 'pwn' },
      { cwdSub: 'sub/inner', entries: ['../outside-marker'], flags: ['-P'] },
    );
    const d = catWith(dotdot);
    expect(((await code(d.cat.installSkill('github.com/acme/skills'))) as CatalogError).code).toBe('unsafe_archive');
    await expect(readFile(outside)).rejects.toThrow();

    const abs = join(work, 'abs-src');
    await writeFile(abs, 'pwn');
    const absBuf = await archive({}, { cwdSub: '', entries: [abs], flags: ['-P'] });
    expect(((await code(catWith(absBuf).cat.installSkill('github.com/acme/skills'))) as CatalogError).code).toBe('unsafe_archive');

    await expect(readdir(join(agentDir, 'skills'))).rejects.toThrow();
  });

  it('maps download failures', async () => {
    const cat = new Catalog({
      agentDir,
      homeDir: agentDir,
      stateDir,
      log: nullLogger,
      download: async () => {
        throw new CatalogError('too big', 'too_large');
      },
    });
    expect(((await code(cat.installSkill('github.com/acme/skills'))) as CatalogError).code).toBe('too_large');
  });
});

describe('defaultDownload', () => {
  const res = (status: number, truncated = false) => ({ finalUrl: '', status, contentType: '', body: Buffer.from('zz'), truncated });

  it('fetches through safeFetch with the 20 MB cap', async () => {
    vi.mocked(safeFetch).mockResolvedValue(res(200));
    const url = 'https://codeload.github.com/acme/skills/tar.gz/HEAD';
    expect((await defaultDownload(url)).toString()).toBe('zz');
    expect(vi.mocked(safeFetch).mock.calls[0]?.[1]).toMatchObject({ maxBytes: 20 * 1024 * 1024 });
  });

  it('maps a 404 and a network error to download_failed, truncation to too_large', async () => {
    const url = 'https://codeload.github.com/acme/skills/tar.gz/HEAD';
    vi.mocked(safeFetch).mockResolvedValueOnce(res(404));
    expect(((await code(defaultDownload(url))) as CatalogError).code).toBe('download_failed');
    vi.mocked(safeFetch).mockRejectedValueOnce(new Error('boom'));
    expect(((await code(defaultDownload(url))) as CatalogError).code).toBe('download_failed');
    vi.mocked(safeFetch).mockResolvedValueOnce(res(200, true));
    expect(((await code(defaultDownload(url))) as CatalogError).code).toBe('too_large');
  });

  it('refuses non-codeload URLs without fetching', async () => {
    expect(((await code(defaultDownload('https://evil.example/x.tgz'))) as CatalogError).code).toBe('download_failed');
    expect(safeFetch).not.toHaveBeenCalled();
  });
});

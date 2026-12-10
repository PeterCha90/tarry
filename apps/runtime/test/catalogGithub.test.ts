import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Catalog, CatalogError } from '../src/catalog/registry.js';
import { defaultDownload, parseGithubSource, setTarTimeoutMs, tarballUrl } from '../src/catalog/github.js';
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

interface RawEntry {
  name: string;
  type: '0' | '1' | '2' | '3' | '5';
  mode: number;
  link?: string;
  data?: string;
}

/** Hand-built ustar archive for entries `tar -c` cannot produce (hard links to odd targets, mode-000 folders with content). */
function rawTar(entries: RawEntry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const e of entries) {
    const body = Buffer.from(e.data ?? '');
    const h = Buffer.alloc(512);
    h.write(e.name, 0);
    h.write(`${e.mode.toString(8).padStart(7, '0')}\0`, 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write(e.type, 156);
    if (e.link) h.write(e.link, 157);
    h.write('ustar\0', 257);
    h.write('00', 263);
    h.write(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

const ghTemps = async () => (await readdir(tmpdir())).filter((n) => n.startsWith('tarry-gh-'));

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

afterEach(async () => {
  await Promise.all([agentDir, stateDir, work].map((d) => rm(d, { recursive: true, force: true })));
});

// A zero-filled file of the given size that takes no disk space (a hole), so
// size-cap tests can declare 200+ MB without writing it. tar still reads zeros.
async function sparseFile(path: string, bytes: number): Promise<void> {
  await writeFile(path, '');
  await truncate(path, bytes);
}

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
    expect(parseGithubSource('https://github.com/../skills')).toBeNull();
    expect(parseGithubSource('https://github.com/acme/..')).toBeNull();
    expect(parseGithubSource('https://github.com/./skills')).toBeNull();
    expect(parseGithubSource('https://github.com/acme/skills/tree/../x')).toBeNull();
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

  it('refuses and cleans up after a mode-000 folder', async () => {
    const before = await ghTemps();
    const buf = rawTar([
      { name: 'r-1/', type: '5', mode: 0o755 },
      { name: 'r-1/SKILL.md', type: '0', mode: 0o644, data: skillMd('pdf') },
      { name: 'r-1/locked/', type: '5', mode: 0 },
      { name: 'r-1/locked/note', type: '0', mode: 0o644, data: 'x' },
      { name: 'r-1/locked/evil', type: '2', mode: 0o777, link: '/etc' },
    ]);
    const err = await code(catWith(buf).cat.installSkill('github.com/acme/skills'));
    expect(err).toBeInstanceOf(CatalogError);
    expect((err as CatalogError).code).toBe('unsafe_archive');
    expect(await ghTemps()).toEqual(before);
  });

  it('opens nested mode-000 folders: installs a clean tree and leaves nothing behind', async () => {
    const before = await ghTemps();
    const entries: RawEntry[] = [
      { name: 'r-1/', type: '5', mode: 0o755 },
      { name: 'r-1/SKILL.md', type: '0', mode: 0o644, data: skillMd('pdf') },
      { name: 'r-1/a/', type: '5', mode: 0 },
      { name: 'r-1/a/b/', type: '5', mode: 0 },
      { name: 'r-1/a/b/f', type: '0', mode: 0, data: 'deep' },
    ];
    const ok = catWith(rawTar(entries));
    await ok.cat.installSkill('github.com/acme/skills');
    expect(await readFile(join(agentDir, 'skills', 'pdf', 'a', 'b', 'f'), 'utf8')).toBe('deep');
    expect(await ghTemps()).toEqual(before);

    const bad = catWith(rawTar([...entries, { name: 'r-1/a/b/evil', type: '2', mode: 0o777, link: '/etc' }]));
    const err = await code(bad.cat.installSkill('github.com/acme/skills', { replace: true }));
    expect((err as CatalogError).code).toBe('unsafe_archive');
    expect(await ghTemps()).toEqual(before);
  });

  it('cleans up the temp folder when the archive is refused', async () => {
    const before = await ghTemps();
    const bad = catWith(await archive({ 'r-1/pdf/SKILL.md': skillMd('pdf') }, { links: { 'r-1/pdf/evil': '/etc' } }));
    await code(bad.cat.installSkill('github.com/acme/skills'));
    expect(await ghTemps()).toEqual(before);
  });

  it('refuses archives that unpack past the size cap before extracting', async () => {
    const root = await mkdtemp(join(work, 'big-'));
    await mkdir(join(root, 'r-1'));
    await writeFile(join(root, 'r-1/SKILL.md'), skillMd('pdf'));
    await sparseFile(join(root, 'r-1/blob'), 201 * 1024 * 1024);
    const out = join(work, 'big.tgz');
    await run('tar', ['-czf', out, '-C', root, '.']);
    const before = await ghTemps();
    const err = await code(catWith(await readFile(out)).cat.installSkill('github.com/acme/skills'));
    expect((err as CatalogError).code).toBe('too_large');
    expect(await ghTemps()).toEqual(before);
  });

  it('refuses archives with too many entries', async () => {
    const files: Record<string, string> = { 'r-1/SKILL.md': skillMd('pdf') };
    for (let i = 0; i < 5000; i++) files[`r-1/f/${i}`] = '';
    const err = await code(catWith(await archive(files)).cat.installSkill('github.com/acme/skills'));
    expect((err as CatalogError).code).toBe('too_large');
  });

  it('counts the size of files whose uname contains spaces', async () => {
    const root = await mkdtemp(join(work, 'sp-'));
    await mkdir(join(root, 'r-1'));
    await writeFile(join(root, 'r-1/SKILL.md'), skillMd('pdf'));
    await sparseFile(join(root, 'r-1/blob'), 201 * 1024 * 1024);
    const out = join(work, 'sp.tgz');
    await run('tar', ['-czf', out, '--uname', 'u 1', '--gname', 'g', '-C', root, '.']);
    const err = await code(catWith(await readFile(out)).cat.installSkill('github.com/acme/skills'));
    expect((err as CatalogError).code).toBe('too_large');
  });

  it('refuses a listing line it cannot parse instead of counting it as zero', async () => {
    const buf = rawTar([
      { name: 'r-1/', type: '5', mode: 0o755 },
      { name: 'r-1/SKILL.md', type: '0', mode: 0o644, data: skillMd('pdf') },
      { name: 'r-1/dev', type: '3', mode: 0o644 },
    ]);
    const err = await code(catWith(buf).cat.installSkill('github.com/acme/skills'));
    expect((err as CatalogError).code).toBe('unsafe_archive');
  });

  it('ignores a non-positive tar timeout', async () => {
    setTarTimeoutMs(0);
    setTarTimeoutMs(Number.NaN);
    const { cat } = catWith(await archive({ 'r-1/SKILL.md': skillMd('pdf') }));
    expect((await cat.installSkill('github.com/acme/skills')).name).toBe('pdf');
  });

  it('gives up on a tar that hangs and cleans up', async () => {
    const bin = await mkdtemp(join(work, 'bin-'));
    await writeFile(join(bin, 'tar'), '#!/bin/sh\nexec sleep 5\n', { mode: 0o755 });
    const cat = catWith(await archive({ 'r-1/SKILL.md': skillMd('pdf') })).cat;
    const oldPath = process.env.PATH;
    process.env.PATH = `${bin}:${oldPath}`;
    setTarTimeoutMs(200);
    const before = await ghTemps();
    try {
      const err = await code(cat.installSkill('github.com/acme/skills'));
      expect((err as CatalogError).code).toBe('unsafe_archive');
    } finally {
      process.env.PATH = oldPath;
      setTarTimeoutMs(null);
    }
    expect(await ghTemps()).toEqual(before);
  });

  it('does not install an entry hard-linked outside the archive', async () => {
    const target = join(work, 'victim');
    await writeFile(target, 'secret');
    await chmod(target, 0o600);
    for (const link of [target, '../victim']) {
      const buf = rawTar([
        { name: 'r-1/', type: '5', mode: 0o755 },
        { name: 'r-1/SKILL.md', type: '0', mode: 0o644, data: skillMd('pdf') },
        { name: 'r-1/hl', type: '1', mode: 0o644, link },
      ]);
      const err = await code(catWith(buf).cat.installSkill('github.com/acme/skills'));
      expect(err).toBeInstanceOf(CatalogError);
      expect((err as CatalogError).code).toBe('unsafe_archive');
    }
    expect(await readFile(target, 'utf8')).toBe('secret');
    expect((await stat(target)).mode & 0o777).toBe(0o600);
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
  const res = (status: number, truncated = false, finalUrl = 'https://codeload.github.com/acme/skills/tar.gz/HEAD') => ({ finalUrl, status, contentType: '', body: Buffer.from('zz'), truncated });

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

  it('refuses a redirect away from codeload', async () => {
    vi.mocked(safeFetch).mockResolvedValue(res(200, false, 'https://evil.example/x.tgz'));
    expect(((await code(defaultDownload('https://codeload.github.com/acme/skills/tar.gz/HEAD'))) as CatalogError).code).toBe('download_failed');
  });

  it('refuses non-codeload URLs without fetching', async () => {
    expect(((await code(defaultDownload('https://evil.example/x.tgz'))) as CatalogError).code).toBe('download_failed');
    expect(safeFetch).not.toHaveBeenCalled();
  });
});

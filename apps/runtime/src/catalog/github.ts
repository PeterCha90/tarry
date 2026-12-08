import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { safeFetch } from '../net/fetch.js';
import { parseSkillMd } from './skillmd.js';
import { CatalogError, NAME_RE } from './types.js';

const run = promisify(execFile);

const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;
const NAME_PART = /^[A-Za-z0-9_.-]+$/;
const MAX_SCAN_DEPTH = 6;
const SKIP_DIRS = new Set(['.git', 'node_modules']);

export interface GithubSource {
  owner: string;
  repo: string;
  ref: string | null;
  path: string;
}

export interface StagedFolder {
  name: string;
  description: string;
  dir: string;
  cleanup(): Promise<void>;
}

/** A ref with slashes (feature/x) is ambiguous in a /tree/ URL; the first segment is taken as the ref. */
export function parseGithubSource(s: string): GithubSource | null {
  const m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(s.trim());
  if (!m?.[1]) return null;
  const parts = m[1].split(/[?#]/)[0]!.split('/').filter(Boolean);
  const [owner, rawRepo, kind, ref, ...rest] = parts;
  const repo = rawRepo?.replace(/\.git$/, '');
  if (!owner || !repo || !NAME_PART.test(owner) || !NAME_PART.test(repo)) return null;
  if (kind === undefined) return { owner, repo, ref: null, path: '' };
  if (kind !== 'tree' || !ref) return null;
  return { owner, repo, ref, path: rest.join('/') };
}

export function tarballUrl(src: { owner: string; repo: string; ref: string | null }): string {
  return `https://codeload.github.com/${src.owner}/${src.repo}/tar.gz/${src.ref ? encodeURIComponent(src.ref) : 'HEAD'}`;
}

export function githubOrigin(src: GithubSource): string {
  const base = `github.com/${src.owner}/${src.repo}`;
  return src.ref ? `${base}/tree/${src.ref}${src.path ? `/${src.path}` : ''}` : base;
}

export async function defaultDownload(url: string): Promise<Buffer> {
  if (!url.startsWith('https://codeload.github.com/')) throw new CatalogError('Only codeload.github.com downloads are allowed', 'download_failed');
  let res;
  try {
    res = await safeFetch(url, { maxBytes: MAX_ARCHIVE_BYTES, timeoutMs: 60_000, accept: 'application/gzip,*/*;q=0.1' });
  } catch (e) {
    throw new CatalogError(`Download failed: ${e instanceof Error ? e.message : String(e)}`, 'download_failed');
  }
  if (res.status !== 200) throw new CatalogError(`GitHub answered ${res.status}`, 'download_failed');
  if (res.truncated) throw new CatalogError('Archive is larger than 20 MB', 'too_large');
  return res.body;
}

/**
 * Downloads and unpacks a repo archive into a temp folder and returns the chosen skill folder in it.
 * Nothing is written outside the temp folder; the archive is checked before and after extraction.
 */
export async function stageGithubSkill(src: GithubSource, download: (url: string) => Promise<Buffer>): Promise<StagedFolder> {
  const tmp = await mkdtemp(join(tmpdir(), 'tarry-gh-'));
  const cleanup = () => rm(tmp, { recursive: true, force: true });
  try {
    const file = join(tmp, 'archive.tgz');
    const out = join(tmp, 'x');
    await writeFile(file, await download(tarballUrl(src)));
    await assertSafeListing(file);
    await mkdir(out);
    await run('tar', ['-xzf', file, '-C', out]).catch(() => {
      throw new CatalogError('Archive could not be unpacked', 'unsafe_archive');
    });
    const root = await realpath(out);
    await assertLinksInside(root, root);
    const base = await archiveBase(root);
    const dir = await chooseSkillDir(base, src.path);
    await assertLinksInside(dir, await realpath(dir));
    const md = await readSkillMd(dir);
    if (!NAME_RE.test(md.name)) throw new CatalogError(`Invalid name "${md.name}"`, 'invalid_name');
    return { name: md.name, description: md.description, dir, cleanup };
  } catch (e) {
    await cleanup();
    throw e;
  }
}

async function assertSafeListing(file: string): Promise<void> {
  let stdout: string;
  try {
    ({ stdout } = await run('tar', ['-tzf', file], { maxBuffer: 64 * 1024 * 1024 }));
  } catch {
    throw new CatalogError('Not a valid tar.gz archive', 'download_failed');
  }
  for (const entry of stdout.split('\n')) {
    if (!entry) continue;
    if (entry.startsWith('/') || entry.startsWith('\\') || /^[A-Za-z]:/.test(entry) || entry.includes('\0')) {
      throw new CatalogError(`Archive entry "${entry}" is an absolute path`, 'unsafe_archive');
    }
    if (entry.split(/[\\/]/).includes('..')) throw new CatalogError(`Archive entry "${entry}" leaves the folder`, 'unsafe_archive');
  }
}

/** GitHub archives wrap everything in one `<owner>-<repo>-<sha>/` folder. */
async function archiveBase(root: string): Promise<string> {
  const entries = await readdir(root, { withFileTypes: true });
  const only = entries.length === 1 ? entries[0] : undefined;
  return only?.isDirectory() ? join(root, only.name) : root;
}

async function chooseSkillDir(base: string, path: string): Promise<string> {
  if (path) {
    if (path.split('/').includes('..')) throw new CatalogError(`Path "${path}" leaves the repository`, 'unsafe_archive');
    const dir = join(base, path);
    const st = await lstat(dir).catch(() => null);
    if (!st?.isDirectory()) throw new CatalogError(`"${path}" is not a folder in this repository`, 'bad_skill');
    if (!(await hasSkillMd(dir))) throw new CatalogError(`"${path}" is not a skill folder (no SKILL.md)`, 'bad_skill');
    return dir;
  }
  const found = await findSkillDirs(base, 0);
  if (found.length === 0) throw new CatalogError('No SKILL.md found in this repository', 'bad_skill');
  const [only] = found;
  if (found.length === 1 && only) return only;
  const choices = await Promise.all(
    found.map(async (d) => ({ name: await skillNameOf(d), path: relative(base, d).split(sep).join('/') })),
  );
  choices.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  throw new CatalogError('This repository holds several skills', 'multiple', choices);
}

async function findSkillDirs(dir: string, depth: number): Promise<string[]> {
  if (await hasSkillMd(dir)) return [dir];
  if (depth >= MAX_SCAN_DEPTH) return [];
  const found: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory() && !SKIP_DIRS.has(e.name)) found.push(...(await findSkillDirs(join(dir, e.name), depth + 1)));
  }
  return found;
}

async function hasSkillMd(dir: string): Promise<boolean> {
  const st = await lstat(join(dir, 'SKILL.md')).catch(() => null);
  return st?.isFile() === true;
}

async function readSkillMd(dir: string) {
  return parseSkillMd(await readFile(join(dir, 'SKILL.md'), 'utf8'));
}

async function skillNameOf(dir: string): Promise<string> {
  try {
    return (await readSkillMd(dir)).name;
  } catch {
    return basename(dir);
  }
}

/** Refuses any symlink under `dir` whose target resolves outside `boundary` (a real path). */
async function assertLinksInside(dir: string, boundary: string): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isSymbolicLink()) {
      const target = await realpath(p).catch(async () => resolve(dirname(p), await readlink(p)));
      if (target !== boundary && !target.startsWith(boundary + sep)) {
        throw new CatalogError(`Archive link "${e.name}" points outside the skill folder`, 'unsafe_archive');
      }
    } else if (e.isDirectory()) {
      await assertLinksInside(p, boundary);
    }
  }
}

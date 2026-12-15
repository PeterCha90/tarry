import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { errMessage, type Logger } from '../log.js';
import { safeFetch } from '../net/fetch.js';
import { parseSkillMd } from './skillmd.js';
import { CatalogError, NAME_RE } from './types.js';

const run = promisify(execFile);

const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;
const NAME_PART = /^[A-Za-z0-9_.-]+$/;
const DOTS_ONLY = /^\.+$/;
// Bounds on what a small gzip can unpack to; the 20 MB cap only covers the compressed body.
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;
const MAX_ENTRIES = 5000;
const TAR_TIMEOUT_MS = 30_000;
const LISTING_MAX_BYTES = 64 * 1024 * 1024;
const CODELOAD_PREFIX = 'https://codeload.github.com/';
const MAX_SCAN_DEPTH = 6;
const SKIP_DIRS = new Set(['.git', 'node_modules']);

let tarTimeoutMs = TAR_TIMEOUT_MS;
/** Test hook: lets a test prove the timeout without waiting 30 s. */
export function setTarTimeoutMs(ms: number | null): void {
  tarTimeoutMs = ms !== null && Number.isFinite(ms) && ms > 0 ? ms : TAR_TIMEOUT_MS;
}

/** Runs tar with a deadline; output overflow and timeouts surface as CatalogErrors, other failures as the raw error. */
async function runTar(args: string[]): Promise<string> {
  try {
    return (await run('tar', args, { maxBuffer: LISTING_MAX_BYTES, timeout: tarTimeoutMs })).stdout;
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { killed?: boolean };
    if (err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new CatalogError('Archive listing is too large', 'too_large');
    if (err.killed) throw new CatalogError('Unpacking the archive took too long', 'unsafe_archive');
    throw e;
  }
}

/**
 * Opens real directories top-down (chmod, then read, then descend) so nested mode-000 folders can be
 * reached. Directories only: a file may be hard-linked to something outside the temp folder and must not change mode.
 */
async function openDirs(dir: string): Promise<void> {
  const st = await lstat(dir);
  if (!st.isDirectory()) return;
  await chmod(dir, st.mode | 0o700);
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory()) await openDirs(join(dir, e.name));
  }
}

/** Only call after the link walk: regular files with a single link cannot alias anything outside the tree. */
async function openFiles(dir: string): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) await openFiles(p);
    else if (e.isFile()) {
      const st = await lstat(p);
      if (st.isFile() && st.nlink === 1) await chmod(p, st.mode | 0o600);
    }
  }
}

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
  if (DOTS_ONLY.test(owner) || DOTS_ONLY.test(repo) || (ref !== undefined && DOTS_ONLY.test(ref))) return null;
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
  if (!url.startsWith(CODELOAD_PREFIX)) throw new CatalogError('Only codeload.github.com downloads are allowed', 'download_failed');
  let res;
  try {
    res = await safeFetch(url, { maxBytes: MAX_ARCHIVE_BYTES, timeoutMs: 60_000, accept: 'application/gzip,*/*;q=0.1' });
  } catch (e) {
    throw new CatalogError(`Download failed: ${e instanceof Error ? e.message : String(e)}`, 'download_failed');
  }
  if (!res.finalUrl.startsWith(CODELOAD_PREFIX)) throw new CatalogError('Download was redirected away from codeload.github.com', 'download_failed');
  if (res.status !== 200) throw new CatalogError(`GitHub answered ${res.status}`, 'download_failed');
  if (res.truncated) throw new CatalogError('Archive is larger than 20 MB', 'too_large');
  return res.body;
}

/**
 * Downloads and unpacks a repo archive into a temp folder and returns the chosen skill folder in it.
 * Nothing is written outside the temp folder; the archive is checked before and after extraction.
 */
export async function stageGithubSkill(
  src: GithubSource,
  download: (url: string) => Promise<Buffer>,
  log?: Logger,
): Promise<StagedFolder> {
  const tmp = await mkdtemp(join(tmpdir(), 'tarry-gh-'));
  // Never throws: a failing cleanup must not replace the real error, and an archive can hold unreadable folders.
  const cleanup = async () => {
    try {
      await openDirs(tmp).catch(() => undefined);
      await rm(tmp, { recursive: true, force: true });
    } catch (e) {
      log?.warn('could not remove temp folder', { dir: tmp, error: errMessage(e) });
    }
  };
  try {
    const file = join(tmp, 'archive.tgz');
    const out = join(tmp, 'x');
    await writeFile(file, await download(tarballUrl(src)));
    await assertSafeListing(file);
    await mkdir(out);
    let dir: string;
    try {
      await runTar(['-xzf', file, '-C', out]);
      // Archives may carry unreadable folders; open them so the walk can see (and refuse) what is inside.
      await openDirs(out);
      const root = await realpath(out);
      await assertTreeSafe(root, root);
      dir = await chooseSkillDir(await archiveBase(root), src.path);
      await assertTreeSafe(dir, await realpath(dir));
      // Only now that no file has a second link: make files readable so the copy into the skills folder works.
      await openFiles(dir);
    } catch (e) {
      if (e instanceof CatalogError) throw e;
      throw new CatalogError(`Archive could not be unpacked: ${errMessage(e)}`, 'unsafe_archive');
    }
    const md = await readSkillMd(dir);
    if (!NAME_RE.test(md.name)) throw new CatalogError(`Invalid name "${md.name}"`, 'invalid_name');
    return { name: md.name, description: md.description, dir, cleanup };
  } catch (e) {
    await cleanup();
    throw e;
  }
}

async function assertSafeListing(file: string): Promise<void> {
  let plain: string;
  try {
    plain = await runTar(['-tzf', file]);
  } catch (e) {
    if (e instanceof CatalogError) throw e;
    throw new CatalogError('Not a valid tar.gz archive', 'download_failed');
  }
  const entries = plain.split('\n').filter(Boolean);
  if (entries.length > MAX_ENTRIES) throw new CatalogError(`Archive has more than ${MAX_ENTRIES} entries`, 'too_large');
  for (const entry of entries) {
    if (entry.startsWith('/') || entry.startsWith('\\') || /^[A-Za-z]:/.test(entry) || entry.includes('\0')) {
      throw new CatalogError(`Archive entry "${entry}" is an absolute path`, 'unsafe_archive');
    }
    if (entry.split(/[\\/]/).includes('..')) throw new CatalogError(`Archive entry "${entry}" leaves the folder`, 'unsafe_archive');
  }
  await assertUnpackedSize(file, entries.length);
}

// bsdtar: "perms links uid gid size date name"; GNU tar: "perms uid/gid size date name".
const SIZE_COLUMN = /^\S+\s+(?:\d+\s+\d+\s+\d+|\d+\/\d+)\s+(\d+)\s/;

/**
 * Sums the size column of the verbose listing. Fails closed: a line that does not parse, or a different
 * line count than the plain listing, means the total cannot be trusted.
 */
async function assertUnpackedSize(file: string, entryCount: number): Promise<void> {
  let verbose: string;
  try {
    verbose = await runTar(['-tvzf', file, '--numeric-owner']);
  } catch (e) {
    if (e instanceof CatalogError) throw e;
    throw new CatalogError('Archive listing could not be read', 'unsafe_archive');
  }
  const lines = verbose.split('\n').filter(Boolean);
  let total = 0;
  for (const line of lines) {
    const m = SIZE_COLUMN.exec(line);
    if (!m?.[1]) throw new CatalogError('Archive listing could not be understood', 'unsafe_archive');
    total += Number(m[1]);
    if (total > MAX_UNPACKED_BYTES) throw new CatalogError('Archive unpacks to more than 200 MB', 'too_large');
  }
  if (lines.length !== entryCount) throw new CatalogError('Archive listing could not be understood', 'unsafe_archive');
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

/** Refuses symlinks whose target leaves `boundary` (a real path) and hard-linked files, which can alias files outside it. */
async function assertTreeSafe(dir: string, boundary: string): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isSymbolicLink()) {
      const target = await realpath(p).catch(async () => resolve(dirname(p), await readlink(p)));
      if (target !== boundary && !target.startsWith(boundary + sep)) {
        throw new CatalogError(`Archive link "${e.name}" points outside the skill folder`, 'unsafe_archive');
      }
    } else if (e.isDirectory()) {
      await assertTreeSafe(p, boundary);
    } else if ((await lstat(p)).nlink > 1) {
      throw new CatalogError(`Archive entry "${e.name}" is a hard link`, 'unsafe_archive');
    }
  }
}

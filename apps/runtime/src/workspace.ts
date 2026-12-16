import { mkdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { rt } from './i18n.js';
import type { Language } from '@tarry/shared';

export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceError';
  }
}

export interface ResolvedWorkspace {
  cwd: string;
  /** Folder name for ai-memory scoping (tarry/<name>); null for the private assistant directory. */
  name: string | null;
}

async function real(p: string): Promise<string | null> {
  try {
    return await realpath(p);
  } catch {
    return null;
  }
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** The folder field takes what people type in a terminal: `~/projects` is under the home folder. */
function expandHome(p: string): string {
  return p === '~' || /^~[\\/]/.test(p) ? join(homedir(), p.slice(1)) : p;
}

/**
 * The allow-listed folders as a chat can use them: real paths of folders that exist, each once, without those
 * already inside another one. A whole disk is never taken. `missing` are entries that could not be used.
 */
export async function resolveFolders(allowlist: readonly string[]): Promise<{ folders: string[]; missing: string[] }> {
  const found: string[] = [];
  const missing: string[] = [];
  for (const entry of allowlist) {
    const path = await real(resolve(expandHome(entry)));
    const isDir = path !== null && (await stat(path).then((s) => s.isDirectory(), () => false));
    // a control character could break out of its line in the prompt
    if (!path || !isDir || dirname(path) === path || /[\u0000-\u001f]/.test(path)) missing.push(entry);
    else if (!found.includes(path)) found.push(path);
  }
  return { folders: found.filter((f) => !found.some((o) => o !== f && inside(o, f))), missing };
}

/**
 * Pick the engine's working directory (PRD 7.1: file-system scope limit).
 * - no request: a private empty sandbox directory (assistant chat),
 * - a request must resolve (after symlinks) to, or inside, an allow-listed folder; it may also be the
 *   plain name of an allow-listed folder.
 */
export async function resolveWorkspace(
  requested: string | undefined | null,
  allowlist: readonly string[],
  assistantDir: string,
  lang?: Language,
): Promise<ResolvedWorkspace> {
  if (!requested) {
    await mkdir(assistantDir, { recursive: true });
    return { cwd: assistantDir, name: null };
  }
  const roots: string[] = [];
  for (const a of allowlist) {
    const r = await real(resolve(expandHome(a)));
    if (r) roots.push(r);
  }
  if (roots.length === 0) throw new WorkspaceError(rt(lang, 'noWorkspaceAllowed'));

  let candidate: string | null = null;
  if (isAbsolute(requested)) candidate = await real(requested);
  else {
    const byName = roots.find((r) => basename(r) === requested);
    candidate = byName ?? (await real(resolve(roots[0] as string, requested)));
  }
  if (!candidate) throw new WorkspaceError(rt(lang, 'workspaceNotFound'));
  if (!roots.some((r) => inside(r, candidate as string))) throw new WorkspaceError(rt(lang, 'workspaceDenied'));
  return { cwd: candidate, name: basename(candidate) };
}

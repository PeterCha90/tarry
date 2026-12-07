import { mkdir, realpath } from 'node:fs/promises';
import { basename, isAbsolute, relative, resolve } from 'node:path';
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
    const r = await real(resolve(a));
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

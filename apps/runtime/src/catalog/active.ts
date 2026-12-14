import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { McpServerSpec } from '@tarry/shared';
import { errMessage, type Logger } from '../log.js';
import { NAME_RE } from './types.js';

export interface RunSkill {
  name: string;
  description: string;
  dir: string;
}

export interface RunCapabilities {
  /** null when no skill is enabled */
  pluginRoot: string | null;
  skills: RunSkill[];
  /** Enabled servers only; `tarry` is never included. */
  mcpServers: Record<string, McpServerSpec>;
  /** ego-browser is enabled and not missing */
  egoBrowser: boolean;
  /** ego lite is installed on this PC, whether or not the skill is enabled */
  egoInstalled: boolean;
  /** Aside is the browser this run drives (ego lite is not available); set per run by the job processor */
  asideInstalled?: boolean;
}

export const NO_CAPABILITIES: RunCapabilities = { pluginRoot: null, skills: [], mcpServers: {}, egoBrowser: false, egoInstalled: false };

const PLUGIN_NAME = 'tarry-skills';

const STALE_MS = 24 * 60 * 60 * 1000;

/**
 * Builds (or reuses) the local Claude plugin that exposes the enabled skills. The folder name is a hash of
 * its content, so an unchanged skill set keeps the same path between runs. A reused folder gets its mtime
 * touched. Superseded folders are not removed while fresh, because an earlier run may still be using one;
 * only folders untouched for 24 hours are cleaned up, and a failing cleanup is logged and ignored.
 */
export async function buildPluginRoot(stateDir: string, skills: RunSkill[], log?: Logger): Promise<string | null> {
  const bad = skills.find((s) => !NAME_RE.test(s.name));
  if (bad) throw new Error(`Invalid skill name "${bad.name}"`);
  if (skills.length === 0) return null;
  const base = join(stateDir, 'active-skills');
  const sorted = [...skills].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const hash = createHash('sha256')
    .update(sorted.map((s) => `${s.name}=${s.dir}`).join('\n'))
    .digest('hex')
    .slice(0, 12);
  const root = join(base, hash);
  await mkdir(base, { recursive: true, mode: 0o700 });
  const reusable = await stat(join(root, '.claude-plugin', 'plugin.json')).then(
    () => true,
    () => false,
  );
  if (reusable) {
    const now = new Date();
    await utimes(root, now, now).catch(() => undefined);
  } else {
    const tmp = join(base, `.tmp-${randomBytes(6).toString('hex')}`);
    try {
      await mkdir(join(tmp, '.claude-plugin'), { recursive: true });
      await writeFile(join(tmp, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: PLUGIN_NAME }));
      await mkdir(join(tmp, 'skills'));
      for (const s of sorted) await symlink(s.dir, join(tmp, 'skills', s.name), 'dir');
      await rm(root, { recursive: true, force: true });
      await rename(tmp, root);
    } catch (e) {
      await rm(tmp, { recursive: true, force: true });
      throw e;
    }
  }
  await removeStale(base, hash, log);
  return root;
}

async function removeStale(base: string, keep: string, log?: Logger): Promise<void> {
  try {
    for (const entry of await readdir(base)) {
      if (entry === keep) continue;
      try {
        const age = Date.now() - (await stat(join(base, entry))).mtimeMs;
        if (age > STALE_MS) await rm(join(base, entry), { recursive: true, force: true });
      } catch (e) {
        log?.warn('could not remove old skill plugin folder', { entry, error: errMessage(e) });
      }
    }
  } catch (e) {
    log?.warn('could not clean old skill plugin folders', { error: errMessage(e) });
  }
}

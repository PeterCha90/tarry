import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { McpServerSpec } from '@tarry/shared';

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
}

export const NO_CAPABILITIES: RunCapabilities = { pluginRoot: null, skills: [], mcpServers: {}, egoBrowser: false };

const PLUGIN_NAME = 'tarry-skills';

/**
 * Builds (or reuses) the local Claude plugin that exposes the enabled skills. The folder name is a hash of
 * its content, so an unchanged skill set keeps the same path between runs and a running engine never sees
 * its plugin change under it; superseded folders are removed only after the new one is in place.
 */
export async function buildPluginRoot(stateDir: string, skills: RunSkill[]): Promise<string | null> {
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
  if (!reusable) {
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
  for (const entry of await readdir(base)) {
    if (entry !== hash) await rm(join(base, entry), { recursive: true, force: true });
  }
  return root;
}

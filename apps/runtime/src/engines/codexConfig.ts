import { chmod, lstat, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { McpServerSpec } from '@tarry/shared';
import type { RunSkill } from '../catalog/active.js';

// Codex 0.167 (checked against openai/codex source through Context7, not by running a model session):
// - Skills: `$CODEX_HOME/skills/<name>/SKILL.md` is still scanned as the user skills root (marked deprecated
//   in favour of ~/.agents/skills, which Tarry must not touch). Confidence: high that it is read, medium that
//   it stays so in later versions.
// - MCP stdio: `command`, `args`, `env` (table). Streamable HTTP: `url`, `http_headers` (static table),
//   `env_http_headers`, `bearer_token_env_var`. There is no sse transport.
// - `workspace-write` denies network by default, so ego-browser (talks to a running browser) is probably
//   blocked; the sandbox is deliberately not widened.

/** Folder under CODEX_HOME that `codex exec` reads user skills from. */
export const CODEX_SKILLS_DIR = 'skills';
/** Key of the static header table on a streamable-HTTP server. */
export const CODEX_HTTP_HEADERS_KEY = 'http_headers';

/** A JSON string is a valid TOML basic string except for DEL, which TOML forbids unescaped. */
export const tomlStr = (s: string): string => JSON.stringify(s).replace(/\u007f/g, '\\u007f');

const tomlArray = (a: string[]) => `[${a.map(tomlStr).join(', ')}]`;
const tomlTable = (o: Record<string, string>) =>
  `{ ${Object.entries(o)
    .map(([k, v]) => `${tomlStr(k)} = ${tomlStr(v)}`)
    .join(', ')} }`;

export function codexSupports(spec: McpServerSpec): boolean {
  return spec.type === 'stdio' || spec.type === 'http';
}

export function codexConfigToml(servers: Record<string, McpServerSpec>): string {
  const out: string[] = [];
  for (const [name, spec] of Object.entries(servers)) {
    if (!codexSupports(spec)) continue;
    out.push(`[mcp_servers.${name}]`);
    if (spec.type === 'stdio') {
      out.push(`command = ${tomlStr(spec.command)}`);
      if (spec.args?.length) out.push(`args = ${tomlArray(spec.args)}`);
      if (spec.env && Object.keys(spec.env).length) out.push(`env = ${tomlTable(spec.env)}`);
    } else {
      out.push(`url = ${tomlStr(spec.url)}`);
      if (spec.headers && Object.keys(spec.headers).length) out.push(`${CODEX_HTTP_HEADERS_KEY} = ${tomlTable(spec.headers)}`);
    }
    out.push('');
  }
  return out.join('\n');
}

/** Holds MCP env and header values, so it is owner-only. Nothing else in this home is written as config. */
export async function writeCodexConfig(codexHome: string, servers: Record<string, McpServerSpec>): Promise<void> {
  const file = join(codexHome, 'config.toml');
  await writeFile(file, codexConfigToml(servers), { mode: 0o600 });
  await chmod(file, 0o600); // writeFile's mode only applies when the file is created
}

/** Only symlinks are managed here; Codex keeps its own `.system` skills in the same folder. */
export async function linkCodexSkills(codexHome: string, skills: RunSkill[]): Promise<void> {
  const root = join(codexHome, CODEX_SKILLS_DIR);
  await mkdir(root, { recursive: true });
  const keep = new Set(skills.map((s) => s.name));
  for (const e of await readdir(root, { withFileTypes: true })) {
    if (e.isSymbolicLink() && !keep.has(e.name)) await rm(join(root, e.name), { force: true });
  }
  for (const s of skills) {
    const link = join(root, s.name);
    if (await lstat(link).then(() => true, () => false)) await rm(link, { recursive: true, force: true });
    await symlink(s.dir, link, 'dir');
  }
}

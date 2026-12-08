import { randomBytes } from 'node:crypto';
import { chmod, lstat, mkdir, readdir, readFile, readlink, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { McpServerSpec } from '@tarry/shared';
import type { RunSkill } from '../catalog/active.js';
import { NAME_RE } from '../catalog/types.js';
import { nullLogger, type Logger } from '../log.js';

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

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function specStrings(spec: McpServerSpec): string[] {
  return spec.type === 'stdio'
    ? [spec.command, ...(spec.args ?? []), ...Object.entries(spec.env ?? {}).flat()]
    : [spec.url, ...Object.entries(spec.headers ?? {}).flat()];
}

/** Warnings carry the server name only, never values: they may be secrets. */
export function codexConfigToml(servers: Record<string, McpServerSpec>, log: Logger = nullLogger): string {
  const out: string[] = [];
  for (const [name, spec] of Object.entries(servers)) {
    if (!codexSupports(spec)) continue;
    if (!NAME_RE.test(name)) {
      log.warn('codex: skipping MCP server with an invalid name', { name });
      continue;
    }
    // A lone surrogate cannot be written as valid TOML and Codex would reject the whole file.
    if (!specStrings(spec).every((v) => !LONE_SURROGATE.test(v))) {
      log.warn('codex: skipping MCP server with an unencodable value', { name });
      continue;
    }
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

const tmpSuffix = () => `${process.pid}-${randomBytes(4).toString('hex')}.tmp`;

/**
 * Holds MCP env and header values, so it is owner-only. Runs share this home: a Codex process that is
 * already starting must never see a truncated file, so the file is replaced by rename and left alone
 * when nothing changed.
 */
export async function writeCodexConfig(codexHome: string, servers: Record<string, McpServerSpec>, log: Logger = nullLogger): Promise<void> {
  const file = join(codexHome, 'config.toml');
  const content = codexConfigToml(servers, log);
  const current = await readFile(file, 'utf8').catch(() => null);
  if (current === content) {
    if (((await stat(file)).mode & 0o777) !== 0o600) await chmod(file, 0o600);
    return;
  }
  const tmp = join(codexHome, `config.toml.${tmpSuffix()}`);
  try {
    await writeFile(tmp, content, { mode: 0o600, flag: 'wx' });
    await rename(tmp, file);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

/** Only symlinks are managed here; Codex keeps its own `.system` skills in the same folder. */
export async function linkCodexSkills(codexHome: string, skills: RunSkill[], log: Logger = nullLogger): Promise<void> {
  const root = resolve(codexHome, CODEX_SKILLS_DIR);
  await mkdir(root, { recursive: true });
  const wanted = skills.filter((s) => {
    if (NAME_RE.test(s.name) && dirname(resolve(root, s.name)) === root) return true;
    log.warn('codex: skipping skill with an invalid name', { name: s.name });
    return false;
  });
  const keep = new Set(wanted.map((s) => s.name));
  for (const e of await readdir(root, { withFileTypes: true })) {
    if (e.isSymbolicLink() && !keep.has(e.name)) await rm(join(root, e.name), { force: true });
  }
  for (const s of wanted) {
    const link = join(root, s.name);
    const st = await lstat(link).catch(() => null);
    if (st && !st.isSymbolicLink()) {
      log.warn('codex: a real folder already has this skill name, leaving it', { name: s.name });
      continue;
    }
    if (st && (await readlink(link)) === s.dir) continue;
    if (!st) {
      try {
        await symlink(s.dir, link, 'dir');
        continue;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        if ((await readlink(link).catch(() => null)) === s.dir) continue; // another run just made it
      }
    }
    // Swap in place so a Codex process scanning the folder never sees the link missing.
    const tmp = join(root, `.${s.name}.${tmpSuffix()}`);
    await symlink(s.dir, tmp, 'dir');
    await rename(tmp, link).catch(async (e) => {
      await rm(tmp, { force: true });
      throw e;
    });
  }
}

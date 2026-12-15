import { access, constants, readdir, readFile, stat } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import type { FoundMcp, FoundSkill, McpServerSpec } from '@tarry/shared';
import { NAME_RE } from './types.js';
import { parseSkillMd } from './skillmd.js';

const SKILL_ROOTS: Array<{ from: FoundSkill['from']; parts: string[] }> = [
  { from: 'claude-code', parts: ['.claude', 'skills'] },
  { from: 'agents', parts: ['.agents', 'skills'] },
  { from: 'codex', parts: ['.codex', 'skills'] },
];

export const EGO_SKILL_NAME = 'ego-browser';

export async function findSkills(homeDir: string): Promise<FoundSkill[]> {
  const out: FoundSkill[] = [];
  const seen = new Set<string>();
  for (const root of SKILL_ROOTS) {
    const base = join(homeDir, ...root.parts);
    const entries = await readdir(base, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      // Symlinked folders are followed on purpose: ~/.claude/skills often links into ~/.agents.
      const path = join(base, entry.name);
      if (!entry.isDirectory() && !(entry.isSymbolicLink() && (await isDir(path)))) continue;
      try {
        const md = parseSkillMd(await readFile(join(path, 'SKILL.md'), 'utf8'));
        if (!NAME_RE.test(md.name) || seen.has(md.name)) continue;
        seen.add(md.name);
        out.push({ name: md.name, description: md.description, path, from: root.from });
      } catch {
        // No readable SKILL.md: not a skill folder.
      }
    }
  }
  return out;
}

export async function findMcp(homeDir: string): Promise<Array<FoundMcp & { spec: McpServerSpec }>> {
  let servers: unknown;
  try {
    servers = (JSON.parse(await readFile(join(homeDir, '.claude.json'), 'utf8')) as { mcpServers?: unknown }).mcpServers;
  } catch {
    return [];
  }
  if (!isRecord(servers)) return [];
  const out: Array<FoundMcp & { spec: McpServerSpec }> = [];
  for (const [name, raw] of Object.entries(servers)) {
    // Servers that sign in through OAuth cannot be run by the engine, so they are not offered.
    if (!NAME_RE.test(name) || !isRecord(raw) || 'oauth' in raw) continue;
    const spec = toSpec(raw);
    if (spec) out.push({ name, type: spec.type, from: 'claude-code', spec });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function detectEgo(homeDir: string, pathEnv: string | undefined): Promise<{ dir: string } | null> {
  const dirs = [...(pathEnv ?? '').split(delimiter).filter(Boolean), join(homeDir, '.local', 'bin')];
  let found = false;
  for (const d of dirs) {
    if (await isExecutable(join(d, 'ego-browser'))) {
      found = true;
      break;
    }
  }
  if (!found) return null;
  const dir = join(homeDir, '.local', 'share', 'ego', 'ego-skills');
  return (await stat(join(dir, 'SKILL.md')).then((s) => s.isFile(), () => false)) ? { dir } : null;
}

function toSpec(raw: Record<string, unknown>): McpServerSpec | null {
  const strings = (v: unknown): Record<string, string> | undefined =>
    isRecord(v) && Object.values(v).every((x) => typeof x === 'string') ? (v as Record<string, string>) : undefined;
  if (typeof raw.url === 'string' && (raw.type === 'sse' || raw.type === 'http' || raw.type === undefined)) {
    const headers = strings(raw.headers);
    return { type: raw.type ?? 'http', url: raw.url, ...(headers && { headers }) };
  }
  if (typeof raw.command === 'string' && (raw.type === undefined || raw.type === 'stdio')) {
    const args = Array.isArray(raw.args) && raw.args.every((x) => typeof x === 'string') ? (raw.args as string[]) : undefined;
    const env = strings(raw.env);
    return { type: 'stdio', command: raw.command, ...(args && { args }), ...(env && { env }) };
  }
  return null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const isDir = (p: string) => stat(p).then((s) => s.isDirectory(), () => false);

async function isExecutable(p: string): Promise<boolean> {
  try {
    if (!(await stat(p)).isFile()) return false;
    await access(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

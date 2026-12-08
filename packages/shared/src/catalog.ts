import { z } from 'zod';


export type SkillSource = 'local' | 'github' | 'claude-code' | 'ego';
export type McpType = 'stdio' | 'http' | 'sse';
export type McpServerSpec =
  | { type: 'stdio'; command: string; args?: string[]; env?: Record<string, string> }
  | { type: 'http' | 'sse'; url: string; headers?: Record<string, string> };

export interface SkillView {
  name: string;
  description: string;
  enabled: boolean;
  source: SkillSource;
  origin: string;
  missing?: boolean;
}

export interface McpView {
  name: string;
  type: McpType;
  enabled: boolean;
  source: 'manual' | 'claude-code';
  target: string;
  codex: boolean;
}

export interface FoundSkill {
  name: string;
  description: string;
  path: string;
  from: 'claude-code' | 'agents' | 'codex';
}

export interface FoundMcp {
  name: string;
  type: McpType;
  from: 'claude-code';
  /** Command with masked args, or URL without query; same form as McpView.target. */
  target?: string;
}

export interface BuiltinTool {
  name: string;
  description: string;
}

export interface CatalogView {
  skills: SkillView[];
  mcp: McpView[];
  found: { skills: FoundSkill[]; mcp: FoundMcp[] };
  builtin: BuiltinTool[];
}

export const AgentCatalogSchema: z.ZodType<AgentCatalog> = z.object({
  v: z.literal(1),
  commands: z.array(z.object({ name: z.string(), description: z.string() })),
  skills: z.array(z.object({ name: z.string(), description: z.string(), enabled: z.boolean() })),
  mcp: z.array(z.object({ name: z.string(), type: z.enum(['stdio', 'http', 'sse']), enabled: z.boolean() })),
});

export interface AgentCatalog {
  v: 1;
  commands: Array<{ name: string; description: string }>;
  skills: Array<{ name: string; description: string; enabled: boolean }>;
  mcp: Array<{ name: string; type: McpType; enabled: boolean }>;
}

export interface SlashItem {
  kind: 'command' | 'skill';
  name: string;
  description: string;
}

const MAX_SLASH_ITEMS = 8;

/** The text after a leading "/" while the user is still typing the command word; null otherwise. */
export function slashQuery(text: string): string | null {
  const m = /^\/([^\s/]*)$/.exec(text);
  return m ? m[1]! : null;
}

export function filterSlashItems(catalog: AgentCatalog | null, query: string): SlashItem[] {
  if (!catalog) return [];
  const q = query.toLowerCase();
  const commands: SlashItem[] = catalog.commands.map((c) => ({ kind: 'command', ...c }));
  const skills = catalog.skills.filter((s) => s.enabled).sort((a, b) => a.name.localeCompare(b.name));
  const byName = skills.filter((s) => s.name.toLowerCase().includes(q));
  const byDesc = skills.filter(
    (s) => !s.name.toLowerCase().includes(q) && s.description.toLowerCase().includes(q),
  );
  const toItem = (s: { name: string; description: string }): SlashItem => ({
    kind: 'skill',
    name: s.name,
    description: s.description,
  });
  return [
    ...commands.filter((c) => c.name.toLowerCase().includes(q)),
    ...byName.map(toItem),
    ...byDesc.map(toItem),
  ].slice(0, MAX_SLASH_ITEMS);
}

export function parseSlashCommand(text: string): { name: string; rest: string } | null {
  const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m ? { name: m[1]!.toLowerCase(), rest: (m[2] ?? '').trim() } : null;
}

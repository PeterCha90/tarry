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

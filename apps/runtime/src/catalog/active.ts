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

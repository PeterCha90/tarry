import { AgentCatalogSchema, type AgentCatalog } from '@tarry/shared';

/** The device row's jsonb is written by another process, so anything that is not a valid v1 catalog counts as none. */
export function parseAgentCatalog(raw: unknown): AgentCatalog | null {
  const parsed = AgentCatalogSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

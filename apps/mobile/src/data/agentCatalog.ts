import { AgentCatalogSchema, type AgentCatalog, type Device } from '@tarry/shared';

/** The catalog the PC published on its device row; a missing column, null or a malformed value means "nothing". */
export function catalogFromDevice(device: Pick<Device, 'agent_catalog'> | Partial<Device> | null | undefined): AgentCatalog | null {
  const parsed = AgentCatalogSchema.safeParse(device?.agent_catalog);
  return parsed.success ? parsed.data : null;
}

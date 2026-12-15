import { z } from 'zod';

export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export type CatalogErrorCode =
  | 'invalid_name'
  | 'reserved'
  | 'exists'
  | 'not_found'
  | 'bad_skill'
  | 'too_large'
  | 'multiple'
  | 'download_failed'
  | 'unsafe_archive';

export class CatalogError extends Error {
  constructor(
    message: string,
    readonly code: CatalogErrorCode,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'CatalogError';
  }
}

const stringMap = z.record(z.string(), z.string());

export const mcpSpecSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('stdio'), command: z.string(), args: z.array(z.string()).optional(), env: stringMap.optional() }),
  z.object({ type: z.literal('http'), url: z.string(), headers: stringMap.optional() }),
  z.object({ type: z.literal('sse'), url: z.string(), headers: stringMap.optional() }),
]);

const skillSource = z.enum(['local', 'github', 'claude-code', 'ego']);

export const registrySchema = z.object({
  v: z.literal(1),
  // Set when the user removes the auto-detected ego skill so detection does not bring it back.
  egoDismissed: z.boolean().optional(),
  skills: z.record(
    z.string(),
    z.object({ enabled: z.boolean(), source: skillSource, origin: z.string(), installedAt: z.string() }),
  ),
  mcp: z.record(
    z.string(),
    z.intersection(
      mcpSpecSchema,
      z.object({ enabled: z.boolean(), source: z.enum(['manual', 'claude-code']), installedAt: z.string() }),
    ),
  ),
});

export type Registry = z.infer<typeof registrySchema>;
export type RegistryMcp = Registry['mcp'][string];

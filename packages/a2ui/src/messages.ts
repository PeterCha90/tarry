import { z } from 'zod';
import { A2UI_VERSIONS, TARRY_CATALOG_ID } from './constants.js';
import type { TarryComponent } from './components.js';

const version = z.enum(A2UI_VERSIONS);
const surfaceId = z.string().min(1, 'surfaceId must not be empty');

export const CreateSurfaceMessageSchema = z
  .object({
    version,
    createSurface: z
      .object({
        surfaceId,
        catalogId: z.literal(TARRY_CATALOG_ID),
        theme: z.unknown().optional(),
        sendDataModel: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();

/** Components are validated one by one against the catalog (see validate.ts). */
export const UpdateComponentsMessageSchema = z
  .object({
    version,
    updateComponents: z
      .object({ surfaceId, components: z.array(z.unknown()).min(1, 'components must not be empty') })
      .strict(),
  })
  .strict();

export const UpdateDataModelMessageSchema = z
  .object({
    version,
    updateDataModel: z
      .object({ surfaceId, path: z.string().optional(), value: z.unknown().optional() })
      .strict(),
  })
  .strict();

export const DeleteSurfaceMessageSchema = z
  .object({ version, deleteSurface: z.object({ surfaceId }).strict() })
  .strict();

export const MESSAGE_KINDS = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const messageSchemas = {
  createSurface: CreateSurfaceMessageSchema,
  updateComponents: UpdateComponentsMessageSchema,
  updateDataModel: UpdateDataModelMessageSchema,
  deleteSurface: DeleteSurfaceMessageSchema,
} as const;

type V = z.infer<typeof version>;
export interface CreateSurfaceMessage {
  version: V;
  createSurface: { surfaceId: string; catalogId: typeof TARRY_CATALOG_ID; theme?: unknown; sendDataModel?: boolean };
}
export interface UpdateComponentsMessage {
  version: V;
  updateComponents: { surfaceId: string; components: TarryComponent[] };
}
export interface UpdateDataModelMessage {
  version: V;
  updateDataModel: { surfaceId: string; path?: string; value?: unknown };
}
export interface DeleteSurfaceMessage {
  version: V;
  deleteSurface: { surfaceId: string };
}
export type A2uiMessage =
  | CreateSurfaceMessage
  | UpdateComponentsMessage
  | UpdateDataModelMessage
  | DeleteSurfaceMessage;

export function messageKind(msg: unknown): MessageKind | null {
  if (typeof msg !== 'object' || msg === null) return null;
  const found = MESSAGE_KINDS.filter((k) => k in msg);
  return found.length === 1 ? (found[0] as MessageKind) : null;
}

import { z } from 'zod';
import { EngineSchema, JobKindSchema, type JobKind } from './entities.js';

export const JOB_KINDS = JobKindSchema.options;

export const A2uiActionPayloadSchema = z.object({
  action: z.string().min(1),
  surfaceId: z.string().min(1),
  context: z.record(z.string(), z.unknown()).default({}),
});
export type A2uiActionPayload = z.infer<typeof A2uiActionPayloadSchema>;

/** kind=chat. Either a user prompt or an A2UI agent action (or both). */
export const ChatJobPayloadSchema = z
  .object({
    prompt: z.string().optional(),
    engine: EngineSchema.optional(),
    attachment_transfer_ids: z.array(z.string()).optional(),
    /** The agent bubble the user is commenting on; the runtime quotes it in the prompt. */
    reply_to_message_id: z.string().optional(),
    /** The 메모장 note that was open next to the small chat; the runtime shows its text to the engine. */
    open_note_id: z.string().optional(),
    action: A2uiActionPayloadSchema.optional(),
    /** Optional workspace name/path the chat job should run in. */
    workspace: z.string().optional(),
  })
  .refine((p) => p.prompt !== undefined || p.action !== undefined, {
    message: 'chat payload needs `prompt` or `action`',
  });

export const MemoryListJobPayloadSchema = z.object({
  limit: z.number().int().positive().max(200).optional(),
  cursor: z.string().optional(),
});
export const MemorySearchJobPayloadSchema = z.object({
  query: z.string().min(1),
  limit: z.number().int().positive().max(100).optional(),
});
export const MemoryDeleteJobPayloadSchema = z.object({
  page_path: z.string().min(1),
});
/** The 기억 screen's knowledge graph: every wiki page and the links between them. */
export const WikiGraphJobPayloadSchema = z.object({
  limit: z.number().int().positive().max(1000).optional(),
});
/** One wiki page, by node id (`topics/<slug>` or `sources/<kind>/<key>`). */
export const WikiPageJobPayloadSchema = z.object({
  id: z.string().min(1),
});
export const WikiSearchJobPayloadSchema = z.object({
  query: z.string().min(1),
  limit: z.number().int().positive().max(100).optional(),
});
/** "잊기": drops the page from the wiki and keeps it out of later syncs. */
export const WikiDeleteJobPayloadSchema = z.object({
  id: z.string().min(1),
});
export const HandoffJobPayloadSchema = z.object({
  from_engine: EngineSchema,
  to_engine: EngineSchema,
  summary: z.string().optional(),
});

export const JobPayloadSchemas = {
  chat: ChatJobPayloadSchema,
  memory_list: MemoryListJobPayloadSchema,
  memory_search: MemorySearchJobPayloadSchema,
  memory_delete: MemoryDeleteJobPayloadSchema,
  handoff: HandoffJobPayloadSchema,
  wiki_graph: WikiGraphJobPayloadSchema,
  wiki_page: WikiPageJobPayloadSchema,
  wiki_search: WikiSearchJobPayloadSchema,
  wiki_delete: WikiDeleteJobPayloadSchema,
} as const satisfies Record<JobKind, z.ZodType>;

export type JobPayloadMap = { [K in JobKind]: z.infer<(typeof JobPayloadSchemas)[K]> };
export type JobPayload<K extends JobKind = JobKind> = JobPayloadMap[K];

export type JobPayloadParse<K extends JobKind> =
  | { ok: true; payload: JobPayloadMap[K] }
  | { ok: false; error: string };

export function parseJobPayload<K extends JobKind>(kind: K, payload: unknown): JobPayloadParse<K> {
  const schema = JobPayloadSchemas[kind] as unknown as z.ZodType<JobPayloadMap[K]>;
  const r = schema.safeParse(payload);
  return r.success ? { ok: true, payload: r.data } : { ok: false, error: z.prettifyError(r.error) };
}

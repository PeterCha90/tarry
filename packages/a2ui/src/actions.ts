import { z } from 'zod';
import { BindingSchema, isBinding } from './dyn.js';
import { resolvePointer } from './pointer.js';

/** All action names (docs/UI-CATALOG.md section 10). */
export const ACTION_NAMES = [
  'agent.send',
  'todo.toggle',
  'todo.create',
  'event.create',
  'event.update',
  'bookmark.markRead',
  'memory.forget',
  'open.url',
  'open.screen',
  'confirm.approve',
  'confirm.reject',
  'secure.submit',
  'secure.cancel',
] as const;
export type ActionName = (typeof ACTION_NAMES)[number];
export const ActionNameSchema = z.enum(ACTION_NAMES);

const ContextValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null(), BindingSchema]);

/** `{ event: { name, context? } }` (A2UI v0.9 event action shape). */
export const ActionSchema = z
  .object({
    event: z
      .object({
        name: ActionNameSchema,
        context: z.record(z.string(), ContextValueSchema).optional(),
      })
      .strict(),
  })
  .strict();
export type Action = z.infer<typeof ActionSchema>;

/** Context keys each action needs (checked by validateMessages). */
export const ACTION_REQUIRED_CONTEXT: Partial<Record<ActionName, readonly string[]>> = {
  'todo.toggle': ['todoId'],
  'bookmark.markRead': ['bookmarkId'],
  'memory.forget': ['pagePath'],
  'open.url': ['url'],
  'open.screen': ['screen'],
  'event.update': ['eventId'],
  'secure.submit': ['sealed'],
};

export type ActionClassification =
  | { target: 'local' }
  /** Becomes an `agent_jobs` row. `jobKind` is the job kind to use. */
  | { target: 'agent'; jobKind: 'chat' | 'memory_delete' };

const LOCAL: ReadonlySet<ActionName> = new Set([
  'todo.toggle',
  'todo.create',
  'event.create',
  'event.update',
  'bookmark.markRead',
  'open.url',
  'open.screen',
]);

/** Local actions run in the app (work while Core is offline); the rest go through an agent job. */
export function classifyAction(action: Action | ActionName): ActionClassification {
  const name = typeof action === 'string' ? action : action.event.name;
  if (LOCAL.has(name)) return { target: 'local' };
  if (name === 'memory.forget') return { target: 'agent', jobKind: 'memory_delete' };
  return { target: 'agent', jobKind: 'chat' };
}

export function isLocalAction(action: Action | ActionName): boolean {
  return classifyAction(action).target === 'local';
}

/** Resolve context values (literals pass through; bindings read the data model). */
export function resolveActionContext(
  action: Action,
  dataModel: unknown,
  scope?: unknown,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(action.event.context ?? {})) {
    out[k] = isBinding(v) ? resolvePointer(dataModel, v.path, scope) : v;
  }
  return out;
}

/** Payload of an `agent_jobs` row (kind=chat): `{ action, surfaceId, context }`. */
export interface AgentActionPayload {
  action: ActionName;
  surfaceId: string;
  context: Record<string, unknown>;
}

/**
 * Build the agent job payload for an agent action. `agent.send` also carries the
 * whole surface data model (user inputs) under `context.dataModel`.
 */
export function buildAgentActionPayload(
  action: Action,
  surfaceId: string,
  dataModel: unknown,
  scope?: unknown,
): AgentActionPayload {
  const context = resolveActionContext(action, dataModel, scope);
  if (action.event.name === 'agent.send' && dataModel !== undefined) context.dataModel = dataModel;
  return { action: action.event.name, surfaceId, context };
}

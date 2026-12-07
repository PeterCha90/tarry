import { DEFAULT_A2UI_VERSION, SurfaceStore } from '@tarry/a2ui';
import { A2UI_ACTIVITY_TYPE } from '@tarry/shared';
import { isPlainObject } from '../util.js';
import { applyPatch, type PatchOp } from './json-patch.js';
import type { Language } from '@tarry/shared';
import { tr } from '../messages.js';

export interface LiveToolCall {
  id: string;
  name: string;
  /** Raw JSON text streamed through TOOL_CALL_ARGS. */
  args: string;
  status: 'running' | 'done' | 'error';
  result?: string;
  parentMessageId?: string;
}

export interface LiveTextMessage {
  id: string;
  role: string;
  text: string;
  done: boolean;
}

export type LiveRunStatus = 'running' | 'finished' | 'error';

/** Everything the UI needs to show one agent run while it streams. Replaced (not mutated) on every event. */
export interface LiveRun {
  runId: string;
  threadId: string | null;
  status: LiveRunStatus;
  error: { message: string; code?: string } | null;
  messages: LiveTextMessage[];
  /** Concatenated assistant text (what a chat bubble shows). */
  text: string;
  toolCalls: LiveToolCall[];
  /** Surface ids created by this run's a2ui activities, in order. */
  surfaceIds: string[];
  /** Validation problems of a2ui payloads that were rejected (never thrown). */
  surfaceErrors: string[];
  /** Surfaces of this run. Same instance for the whole run; subscribe to it for surface updates. */
  surfaces: SurfaceStore;
  /** activityMessageId -> surface ids it created (internal, used for `replace`). */
  activities: Readonly<Record<string, { content: unknown; surfaceIds: string[] }>>;
  startedAtSeq: number | null;
  lastSeq: number;
}

export function newLiveRun(runId: string): LiveRun {
  return {
    runId,
    threadId: null,
    status: 'running',
    error: null,
    messages: [],
    text: '',
    toolCalls: [],
    surfaceIds: [],
    surfaceErrors: [],
    surfaces: new SurfaceStore(),
    activities: {},
    startedAtSeq: null,
    lastSeq: -1,
  };
}

type Ev = Record<string, unknown> & { type: string };

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function withText(messages: LiveTextMessage[]): { messages: LiveTextMessage[]; text: string } {
  return {
    messages,
    text: messages
      .filter((m) => m.role === 'assistant')
      .map((m) => m.text)
      .join('\n\n'),
  };
}

function upsertMessage(
  messages: LiveTextMessage[],
  id: string,
  update: (m: LiveTextMessage) => LiveTextMessage,
  role = 'assistant',
): LiveTextMessage[] {
  const i = messages.findIndex((m) => m.id === id);
  if (i === -1) return [...messages, update({ id, role, text: '', done: false })];
  return messages.map((m, j) => (j === i ? update(m) : m));
}

function upsertTool(
  calls: LiveToolCall[],
  id: string,
  update: (c: LiveToolCall) => LiveToolCall,
  name = '',
): LiveToolCall[] {
  const i = calls.findIndex((c) => c.id === id);
  if (i === -1) return [...calls, update({ id, name, args: '', status: 'running' })];
  return calls.map((c, j) => (j === i ? update(c) : c));
}

/** Pull A2UI messages out of an ACTIVITY_SNAPSHOT `content` (runtime contract: `{ operations: A2uiMessage[] }`). */
export function extractA2uiOperations(content: unknown): unknown[] | null {
  if (Array.isArray(content)) return content;
  if (!isPlainObject(content)) return null;
  for (const key of ['operations', 'messages', 'a2ui', 'a2ui_messages']) {
    const v = content[key];
    if (Array.isArray(v)) return v;
  }
  if (['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'].some((k) => k in content)) {
    return [content];
  }
  return null;
}

function surfaceIdsOf(ops: readonly unknown[]): string[] {
  const ids: string[] = [];
  for (const op of ops) {
    if (isPlainObject(op) && isPlainObject(op.createSurface) && typeof op.createSurface.surfaceId === 'string') {
      ids.push(op.createSurface.surfaceId);
    }
  }
  return ids;
}

function applyActivity(run: LiveRun, activityId: string, content: unknown, replace: boolean): LiveRun {
  const ops = extractA2uiOperations(content);
  if (!ops) {
    return { ...run, surfaceErrors: [...run.surfaceErrors, `activity ${activityId}: no a2ui operations in content`] };
  }
  const previous = run.activities[activityId];
  if (replace && previous) {
    for (const sid of previous.surfaceIds) {
      if (run.surfaces.has(sid)) run.surfaces.apply([{ version: DEFAULT_A2UI_VERSION, deleteSurface: { surfaceId: sid } }]);
    }
  }
  const result = run.surfaces.process(ops);
  const created = surfaceIdsOf(ops);
  const activities = {
    ...run.activities,
    [activityId]: { content, surfaceIds: replace ? created : [...(previous?.surfaceIds ?? []), ...created] },
  };
  const surfaceIds = [...new Set(Object.values(activities).flatMap((a) => a.surfaceIds))].filter((sid) =>
    run.surfaces.has(sid),
  );
  return {
    ...run,
    surfaceIds,
    surfaceErrors: result.ok
      ? run.surfaceErrors
      : [...run.surfaceErrors, ...result.errors.map((e) => `${e.path}: ${e.message}`)],
    activities,
  };
}

/** Reduces one AG-UI event into the run. `surfaces` is mutated in place (it is its own observable store). */
export function reduceRun(run: LiveRun, event: Ev, seq: number, lang?: Language): LiveRun {
  let next: LiveRun = { ...run, lastSeq: Math.max(run.lastSeq, seq) };
  switch (event.type) {
    case 'RUN_STARTED':
      return { ...next, status: 'running', threadId: str(event.threadId) ?? run.threadId, startedAtSeq: seq };

    case 'RUN_FINISHED':
      return {
        ...next,
        status: 'finished',
        messages: next.messages.map((m) => (m.done ? m : { ...m, done: true })),
        toolCalls: next.toolCalls.map((c) => (c.status === 'running' ? { ...c, status: 'done' } : c)),
      };

    case 'RUN_ERROR':
      return {
        ...next,
        status: 'error',
        error: { message: str(event.message) ?? tr(lang, 'runFailed'), ...(str(event.code) ? { code: str(event.code) as string } : {}) },
        toolCalls: next.toolCalls.map((c) => (c.status === 'running' ? { ...c, status: 'error' } : c)),
      };

    case 'TEXT_MESSAGE_START': {
      const id = str(event.messageId);
      if (!id) return next;
      return { ...next, ...withText(upsertMessage(next.messages, id, (m) => m, str(event.role) ?? 'assistant')) };
    }
    case 'TEXT_MESSAGE_CONTENT': {
      const id = str(event.messageId);
      const delta = str(event.delta) ?? '';
      if (!id) return next;
      return { ...next, ...withText(upsertMessage(next.messages, id, (m) => ({ ...m, text: m.text + delta }))) };
    }
    case 'TEXT_MESSAGE_END': {
      const id = str(event.messageId);
      if (!id) return next;
      return { ...next, ...withText(upsertMessage(next.messages, id, (m) => ({ ...m, done: true }))) };
    }
    case 'TEXT_MESSAGE_CHUNK': {
      const last = next.messages[next.messages.length - 1];
      const id = str(event.messageId) ?? (last && !last.done ? last.id : `chunk-${next.messages.length}`);
      const delta = str(event.delta) ?? '';
      return {
        ...next,
        ...withText(upsertMessage(next.messages, id, (m) => ({ ...m, text: m.text + delta }), str(event.role) ?? 'assistant')),
      };
    }

    case 'TOOL_CALL_START': {
      const id = str(event.toolCallId);
      if (!id) return next;
      const parent = str(event.parentMessageId);
      return {
        ...next,
        toolCalls: upsertTool(next.toolCalls, id, (c) => ({ ...c, name: str(event.toolCallName) ?? c.name, ...(parent ? { parentMessageId: parent } : {}) }), str(event.toolCallName) ?? ''),
      };
    }
    case 'TOOL_CALL_ARGS': {
      const id = str(event.toolCallId);
      if (!id) return next;
      return { ...next, toolCalls: upsertTool(next.toolCalls, id, (c) => ({ ...c, args: c.args + (str(event.delta) ?? '') })) };
    }
    case 'TOOL_CALL_END':
      return next; // args complete; the call stays `running` until its RESULT
    case 'TOOL_CALL_RESULT': {
      const id = str(event.toolCallId);
      if (!id) return next;
      return { ...next, toolCalls: upsertTool(next.toolCalls, id, (c) => ({ ...c, status: 'done', result: str(event.content) ?? c.result })) };
    }
    case 'TOOL_CALL_CHUNK': {
      const id = str(event.toolCallId) ?? next.toolCalls[next.toolCalls.length - 1]?.id;
      if (!id) return next;
      return {
        ...next,
        toolCalls: upsertTool(
          next.toolCalls,
          id,
          (c) => ({ ...c, name: c.name || (str(event.toolCallName) ?? ''), args: c.args + (str(event.delta) ?? '') }),
          str(event.toolCallName) ?? '',
        ),
      };
    }

    case 'MESSAGES_SNAPSHOT': {
      const list = Array.isArray(event.messages) ? event.messages : [];
      let messages = next.messages;
      for (const m of list) {
        if (!isPlainObject(m) || m.role !== 'assistant' || typeof m.id !== 'string' || typeof m.content !== 'string') continue;
        const content = m.content;
        messages = upsertMessage(messages, m.id, (x) => ({ ...x, text: content, done: true }));
      }
      return { ...next, ...withText(messages) };
    }

    case 'ACTIVITY_SNAPSHOT': {
      if (str(event.activityType) !== A2UI_ACTIVITY_TYPE) return next;
      const id = str(event.messageId);
      if (!id) return next;
      return applyActivity(next, id, event.content, event.replace !== false);
    }
    case 'ACTIVITY_DELTA': {
      if (str(event.activityType) !== A2UI_ACTIVITY_TYPE) return next;
      const id = str(event.messageId);
      const prev = id ? next.activities[id] : undefined;
      if (!id || !prev || !Array.isArray(event.patch)) {
        return { ...next, surfaceErrors: [...next.surfaceErrors, 'ACTIVITY_DELTA without a snapshot'] };
      }
      try {
        const patched = applyPatch(prev.content, event.patch as PatchOp[]);
        return applyActivity(next, id, patched, true);
      } catch (e) {
        return { ...next, surfaceErrors: [...next.surfaceErrors, `ACTIVITY_DELTA: ${(e as Error).message}`] };
      }
    }

    default:
      // STATE_* are global (handled by the store); STEP_*, RAW, CUSTOM, REASONING_* are not shown.
      return next;
  }
}

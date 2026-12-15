import { DEFAULT_A2UI_VERSION, SurfaceStore, storeFromOperations } from '@tarry/a2ui';
import type { AgentJob, JobStatus, Message, MessageStatus, UiSurface } from '@tarry/shared';
import { isPlainObject } from '../util.js';
import type { LiveRun, LiveToolCall } from './run-state.js';
import type { Language } from '@tarry/shared';
import { tr } from '../messages.js';

export type DeliveryStatus = 'queued' | 'running' | 'done' | 'failed';

export interface ToolCallView {
  id: string;
  name: string;
  status: 'running' | 'done' | 'error';
  detail?: string;
}

export interface ChatItem {
  /** Stable React key: the message id, or `run:<runId>` for a streaming message that is not persisted yet. */
  key: string;
  role: 'user' | 'agent';
  text: string;
  status: MessageStatus;
  createdAt: string | null;
  messageId: string | null;
  runId: string | null;
  toolCalls: ToolCallView[];
  /** Store with this message's A2UI surfaces (live or persisted), null when it has none. */
  surfaces: SurfaceStore | null;
  surfaceIds: string[];
  /** User messages: state of the job that answers it (offline queue notice). */
  delivery: DeliveryStatus | null;
  /** Persisted `messages.attachment_transfer_ids` (보관소 notes carry their files here; chat uses the job payload). */
  attachmentTransferIds?: string[];
  error: string | null;
  /** True while the text comes from the live stream rather than the DB row. */
  live: boolean;
}

export interface BuildChatItemsInput {
  messages: readonly Message[];
  surfaceRows: readonly UiSurface[];
  runs: Readonly<Record<string, LiveRun>>;
  runOrder: readonly string[];
  jobs: readonly AgentJob[];
  /** Language of fallback texts. Default Korean. */
  lang?: Language;
}

/** `ui_surfaces` rows (+ their data_model) -> one SurfaceStore, or null when nothing applies. */
export function surfaceStoreFromRows(rows: readonly UiSurface[]): SurfaceStore | null {
  if (rows.length === 0) return null;
  const ops: unknown[] = [];
  for (const row of rows) {
    const rowOps = Array.isArray(row.operations) ? row.operations : [];
    ops.push(...rowOps);
    const hasData = rowOps.some((o) => isPlainObject(o) && 'updateDataModel' in o);
    if (!hasData && isPlainObject(row.data_model) && Object.keys(row.data_model).length > 0) {
      ops.push({ version: DEFAULT_A2UI_VERSION, updateDataModel: { surfaceId: row.surface_id, value: row.data_model } });
    }
  }
  const { store, result } = storeFromOperations(ops);
  return result.ok || Object.keys(store.getSnapshot().surfaces).length > 0 ? store : null;
}

const toolView = (c: LiveToolCall): ToolCallView => ({
  id: c.id,
  name: c.name,
  status: c.status,
  ...(c.result ? { detail: c.result.length > 200 ? `${c.result.slice(0, 200)}…` : c.result } : {}),
});

function deliveryOf(job: AgentJob | undefined): DeliveryStatus | null {
  return job ? (job.status satisfies JobStatus) : null;
}

/**
 * Reconciles persisted messages with what is streaming right now.
 *  - persisted rows are the source of truth once `status = complete`;
 *  - a run whose persisted message is still `streaming` (or not written yet) shows the live text;
 *  - tool-call summaries only exist live, so they are attached to the persisted message while the run is in memory;
 *  - live runs without a persisted message appear as a trailing streaming bubble.
 */
/**
 * A user message's files: the row's own ids, else the ones in its job payload (messages sent before the row kept them,
 * or from an older phone build).
 */
function userAttachmentIds(m: Message, job: AgentJob | undefined): string[] {
  if (m.attachment_transfer_ids?.length) return m.attachment_transfer_ids;
  const raw = (job?.payload as { attachment_transfer_ids?: unknown } | null | undefined)?.attachment_transfer_ids;
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
}

export function buildChatItems(input: BuildChatItemsInput): ChatItem[] {
  const surfacesByMessage = new Map<string, UiSurface[]>();
  for (const row of input.surfaceRows) {
    const list = surfacesByMessage.get(row.message_id);
    if (list) list.push(row);
    else surfacesByMessage.set(row.message_id, [row]);
  }
  const jobByMessage = new Map<string, AgentJob>();
  for (const job of input.jobs) if (job.message_id) jobByMessage.set(job.message_id, job);

  const persistedRunIds = new Set<string>();
  const items: ChatItem[] = [];

  for (const m of input.messages) {
    if (m.role === 'user') {
      const files = userAttachmentIds(m, jobByMessage.get(m.id));
      items.push({
        key: m.id,
        role: 'user',
        text: m.content,
        status: m.status,
        createdAt: m.created_at,
        messageId: m.id,
        runId: null,
        toolCalls: [],
        surfaces: null,
        surfaceIds: [],
        delivery: deliveryOf(jobByMessage.get(m.id)),
        ...(files.length ? { attachmentTransferIds: files } : {}),
        error: jobByMessage.get(m.id)?.status === 'failed' ? (jobByMessage.get(m.id)?.error ?? null) : null,
        live: false,
      });
      continue;
    }
    const run = m.run_id ? input.runs[m.run_id] : undefined;
    if (m.run_id) persistedRunIds.add(m.run_id);
    const useLive = !!run && m.status === 'streaming' && run.text.length >= m.content.length;
    const rows = surfacesByMessage.get(m.id) ?? [];
    const persistedStore = surfaceStoreFromRows(rows);
    const surfaces = persistedStore ?? (run && run.surfaceIds.length > 0 ? run.surfaces : null);
    items.push({
      key: m.id,
      role: 'agent',
      text: useLive ? run.text : m.content,
      status: m.status,
      createdAt: m.created_at,
      messageId: m.id,
      runId: m.run_id,
      toolCalls: run ? run.toolCalls.map(toolView) : [],
      surfaces,
      surfaceIds: persistedStore ? rows.map((r) => r.surface_id) : (run?.surfaceIds ?? m.surface_ids),
      delivery: null,
      error: m.status === 'error' ? (run?.error?.message ?? tr(input.lang, 'replyFailed')) : null,
      live: useLive,
    });
  }

  for (const runId of input.runOrder) {
    if (persistedRunIds.has(runId)) continue;
    const run = input.runs[runId];
    if (!run) continue;
    // nothing to show yet (e.g. only state events)
    if (!run.text && run.toolCalls.length === 0 && run.surfaceIds.length === 0 && run.status !== 'error') continue;
    items.push({
      key: `run:${runId}`,
      role: 'agent',
      text: run.text,
      status: run.status === 'running' ? 'streaming' : run.status === 'error' ? 'error' : 'complete',
      createdAt: null,
      messageId: null,
      runId,
      toolCalls: run.toolCalls.map(toolView),
      surfaces: run.surfaceIds.length > 0 ? run.surfaces : null,
      surfaceIds: run.surfaceIds,
      delivery: null,
      error: run.error?.message ?? null,
      live: run.status === 'running',
    });
  }
  return items;
}

export interface QueueState {
  /** Jobs waiting for the Core (status queued). */
  queued: number;
  running: number;
  /** Chat is queueing because the Core is offline (CHAT-7 / 4.4 notice). */
  offlineNotice: boolean;
}

export function deriveQueueState(jobs: readonly AgentJob[], coreOnline: boolean): QueueState {
  const queued = jobs.filter((j) => j.status === 'queued').length;
  const running = jobs.filter((j) => j.status === 'running').length;
  return { queued, running, offlineNotice: !coreOnline && queued > 0 };
}

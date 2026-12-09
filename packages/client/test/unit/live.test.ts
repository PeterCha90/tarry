import { describe, expect, it, vi } from 'vitest';
import { TARRY_CATALOG_ID } from '@tarry/a2ui';
import { A2UI_ACTIVITY_TYPE, type AgentJob, type Message, type UiSurface } from '@tarry/shared';
import { applyPatch } from '../../src/live/json-patch.js';
import { createRowRefResolver, LiveChatStore } from '../../src/live/live-store.js';
import { newLiveRun, reduceRun } from '../../src/live/run-state.js';
import { RunSequencer } from '../../src/live/sequencer.js';
import { buildChatItems, deriveQueueState, surfaceStoreFromRows } from '../../src/live/view.js';

const env = (runId: string, seq: number, event: Record<string, unknown>) => ({ runId, seq, event });
const started = (runId: string, seq = 0) => env(runId, seq, { type: 'RUN_STARTED', threadId: 'conv-1', runId });

const ops = (surfaceId: string, text: string) => [
  { version: 'v0.9.1', createSurface: { surfaceId, catalogId: TARRY_CATALOG_ID } },
  { version: 'v0.9.1', updateComponents: { surfaceId, components: [{ id: 'root', component: 'Text', text }] } },
];

describe('RunSequencer', () => {
  const make = (opts: ConstructorParameters<typeof RunSequencer<{ seq: number; type?: string }>>[1] = {}) => {
    const out: number[] = [];
    const s = new RunSequencer<{ seq: number; type?: string }>((items) => out.push(...items.map((i) => i.seq)), {
      isStart: (i) => i.type === 'start',
      ...opts,
    });
    return { s, out };
  };

  it('reorders out-of-order arrivals and drops duplicates', () => {
    const { s, out } = make();
    s.push({ seq: 1, type: 'start' });
    s.push({ seq: 3 });
    s.push({ seq: 2 });
    s.push({ seq: 2 });
    s.push({ seq: 1 });
    expect(out).toEqual([1, 2, 3]);
    expect(s.pendingCount).toBe(0);
  });

  it('does not assume seq starts at 0', () => {
    const { s, out } = make();
    s.push({ seq: 5, type: 'start' });
    s.push({ seq: 6 });
    expect(out).toEqual([5, 6]);
  });

  it('skips a gap that never fills (and reports it)', () => {
    vi.useFakeTimers();
    try {
      const onGap = vi.fn();
      const { s, out } = make({ gapTimeoutMs: 50, onGap });
      s.push({ seq: 0, type: 'start' });
      s.push({ seq: 2 });
      s.push({ seq: 3 });
      expect(out).toEqual([0]);
      vi.advanceTimersByTime(50);
      expect(out).toEqual([0, 2, 3]);
      expect(onGap).toHaveBeenCalledWith(1, 2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a late joiner starts at the smallest seq it sees after the timeout', () => {
    vi.useFakeTimers();
    try {
      const { s, out } = make({ gapTimeoutMs: 50 });
      s.push({ seq: 7 });
      s.push({ seq: 8 });
      expect(out).toEqual([]);
      vi.advanceTimersByTime(50);
      expect(out).toEqual([7, 8]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flush releases what is buffered in order', () => {
    const { s, out } = make();
    s.push({ seq: 4 });
    s.push({ seq: 3 });
    s.flush();
    expect(out).toEqual([3, 4]);
  });
});

describe('json patch', () => {
  it('applies add / replace / remove / move / copy / test immutably', () => {
    const doc = { a: { b: [1, 2] }, c: 1 };
    const out = applyPatch(doc, [
      { op: 'replace', path: '/c', value: 2 },
      { op: 'add', path: '/a/b/-', value: 3 },
      { op: 'add', path: '/a/b/0', value: 0 },
      { op: 'remove', path: '/a/b/1' },
      { op: 'copy', path: '/d', from: '/c' },
      { op: 'move', path: '/e', from: '/d' },
      { op: 'test', path: '/e', value: 2 },
    ]);
    expect(out).toEqual({ a: { b: [0, 2, 3] }, c: 2, e: 2 });
    expect(doc).toEqual({ a: { b: [1, 2] }, c: 1 });
  });
  it('throws on a failing test or bad path', () => {
    expect(() => applyPatch({ a: 1 }, [{ op: 'test', path: '/a', value: 2 }])).toThrow();
    expect(() => applyPatch({ a: 1 }, [{ op: 'replace', path: '/x/y', value: 2 }])).toThrow();
  });
});

describe('run reducer', () => {
  const run = (events: Record<string, unknown>[]) =>
    events.reduce((r, e, i) => reduceRun(r, e as never, i), newLiveRun('r1'));

  it('assembles streamed text, then finalizes', () => {
    const r = run([
      { type: 'RUN_STARTED', threadId: 't', runId: 'r1' },
      { type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: '안녕' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: '하세요' },
      { type: 'TEXT_MESSAGE_END', messageId: 'm1' },
      { type: 'RUN_FINISHED', threadId: 't', runId: 'r1' },
    ]);
    expect(r).toMatchObject({ status: 'finished', text: '안녕하세요', threadId: 't' });
    expect(r.messages[0]?.done).toBe(true);
  });

  it('tracks tool calls through start/args/end/result', () => {
    const r = run([
      { type: 'TOOL_CALL_START', toolCallId: 'c1', toolCallName: 'create_todo' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'c1', delta: '{"title":' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'c1', delta: '"x"}' },
      { type: 'TOOL_CALL_END', toolCallId: 'c1' },
    ]);
    expect(r.toolCalls[0]).toMatchObject({ name: 'create_todo', args: '{"title":"x"}', status: 'running' });
    const r2 = reduceRun(r, { type: 'TOOL_CALL_RESULT', toolCallId: 'c1', content: 'ok', messageId: 'x' } as never, 9);
    expect(r2.toolCalls[0]).toMatchObject({ status: 'done', result: 'ok' });
    // unfinished tool calls end as error on RUN_ERROR
    const r3 = reduceRun(run([{ type: 'TOOL_CALL_START', toolCallId: 'c2', toolCallName: 'x' }]), { type: 'RUN_ERROR', message: 'boom' } as never, 3);
    expect(r3).toMatchObject({ status: 'error', error: { message: 'boom' } });
    expect(r3.toolCalls[0]?.status).toBe('error');
  });

  it('supports chunk events', () => {
    const r = run([
      { type: 'TEXT_MESSAGE_CHUNK', messageId: 'm', delta: 'a', role: 'assistant' },
      { type: 'TEXT_MESSAGE_CHUNK', delta: 'b' },
      { type: 'TOOL_CALL_CHUNK', toolCallId: 'c', toolCallName: 'n', delta: '{' },
      { type: 'TOOL_CALL_CHUNK', delta: '}' },
    ]);
    expect(r.text).toBe('ab');
    expect(r.toolCalls).toHaveLength(1);
    expect(r.toolCalls[0]).toMatchObject({ name: 'n', args: '{}' });
  });

  it('MESSAGES_SNAPSHOT fills in assistant text for a late joiner', () => {
    const r = run([{ type: 'MESSAGES_SNAPSHOT', messages: [{ id: 'a', role: 'user', content: 'hi' }, { id: 'b', role: 'assistant', content: '답' }] }]);
    expect(r.text).toBe('답');
  });

  it('feeds a2ui activity snapshots into a SurfaceStore, replacing on re-send', () => {
    const r = run([{ type: 'ACTIVITY_SNAPSHOT', messageId: 'act1', activityType: A2UI_ACTIVITY_TYPE, content: { operations: ops('s1', 'v1') } }]);
    expect(r.surfaceIds).toEqual(['s1']);
    const comp = (x: typeof r) => (x.surfaces.getSurface('s1')?.components.root as { text?: string } | undefined)?.text;
    expect(comp(r)).toBe('v1');
    const r2 = reduceRun(r, { type: 'ACTIVITY_SNAPSHOT', messageId: 'act1', activityType: A2UI_ACTIVITY_TYPE, content: { operations: ops('s1', 'v2') } } as never, 5);
    expect(r2.surfaceErrors).toEqual([]);
    expect(comp(r2)).toBe('v2');
    expect(r2.surfaceIds).toEqual(['s1']);
  });

  it('applies ACTIVITY_DELTA patches to the stored content', () => {
    const r = run([{ type: 'ACTIVITY_SNAPSHOT', messageId: 'act', activityType: A2UI_ACTIVITY_TYPE, content: { operations: ops('s', 'v1') } }]);
    const r2 = reduceRun(
      r,
      { type: 'ACTIVITY_DELTA', messageId: 'act', activityType: A2UI_ACTIVITY_TYPE, patch: [{ op: 'replace', path: '/operations/1/updateComponents/components/0/text', value: 'patched' }] } as never,
      3,
    );
    expect((r2.surfaces.getSurface('s')?.components.root as { text?: string }).text).toBe('patched');
  });

  it('records (never throws) invalid a2ui payloads; ignores other activity types', () => {
    const bad = reduceRun(newLiveRun('r'), { type: 'ACTIVITY_SNAPSHOT', messageId: 'a', activityType: A2UI_ACTIVITY_TYPE, content: { operations: [{ nope: 1 }] } } as never, 0);
    expect(bad.surfaceErrors.length).toBeGreaterThan(0);
    expect(bad.surfaceIds).toEqual([]);
    const other = reduceRun(newLiveRun('r'), { type: 'ACTIVITY_SNAPSHOT', messageId: 'a', activityType: 'other', content: {} } as never, 0);
    expect(other.surfaceErrors).toEqual([]);
  });
});

describe('LiveChatStore', () => {
  it('reorders by seq, builds the run and notifies subscribers', async () => {
    const store = new LiveChatStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.ingest(env('r1', 2, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: ' world' }));
    store.ingest(env('r1', 1, { type: 'TEXT_MESSAGE_START', messageId: 'm', role: 'assistant' }));
    store.ingest(started('r1', 0));
    store.ingest(env('r1', 3, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: '!' }));
    await store.idle();
    const run = store.getRun('r1');
    expect(run?.text).toBe(' world!');
    expect(run?.status).toBe('running');
    expect(listener).toHaveBeenCalled();
    store.ingest(env('r1', 4, { type: 'RUN_FINISHED', threadId: 'conv-1', runId: 'r1' }));
    await store.idle();
    expect(store.getRun('r1')?.status).toBe('finished');
    expect(store.getSnapshot().order).toEqual(['r1']);
  });

  it('applies events in order even when an earlier one needs an async {ref} fetch', async () => {
    const resolveRef = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return { type: 'ACTIVITY_SNAPSHOT', messageId: 'a', activityType: A2UI_ACTIVITY_TYPE, content: { operations: ops('big', 'from db') } };
    });
    const store = new LiveChatStore({ resolveRef });
    store.ingest(started('r', 0));
    store.ingest({ runId: 'r', seq: 1, ref: { table: 'ui_surfaces', id: 'row-1' } });
    store.ingest(env('r', 2, { type: 'RUN_FINISHED', threadId: 't', runId: 'r' }));
    await store.idle();
    expect(resolveRef).toHaveBeenCalledWith({ table: 'ui_surfaces', id: 'row-1' });
    const run = store.getRun('r')!;
    expect(run.status).toBe('finished');
    expect(run.surfaceIds).toEqual(['big']);
  });

  it('skips unresolved refs without freezing the stream', async () => {
    const onProblem = vi.fn();
    const store = new LiveChatStore({ resolveRef: async () => null, onProblem });
    store.ingest(started('r', 0));
    store.ingest({ runId: 'r', seq: 1, ref: { table: 't', id: 'x' } });
    store.ingest(env('r', 2, { type: 'RUN_FINISHED', threadId: 't', runId: 'r' }));
    await store.idle();
    expect(store.getRun('r')?.status).toBe('finished');
    expect(onProblem).toHaveBeenCalled();
  });

  it('counts invalid payloads', () => {
    const store = new LiveChatStore();
    store.ingest({ nonsense: true });
    store.ingest(null);
    expect(store.getSnapshot().rejected).toBe(2);
  });

  it('keeps shared state from STATE_SNAPSHOT and STATE_DELTA', async () => {
    const store = new LiveChatStore();
    store.ingest(started('r', 0));
    store.ingest(env('r', 1, { type: 'STATE_SNAPSHOT', snapshot: { coreOnline: true, engine: 'codex', availableEngines: ['codex', 'ollama'], queueLength: 2, memoryStatus: 'ready' } }));
    store.ingest(env('r', 2, { type: 'STATE_DELTA', delta: [{ op: 'replace', path: '/queueLength', value: 1 }] }));
    store.ingest(env('r', 3, { type: 'STATE_DELTA', delta: [{ op: 'replace', path: '/queueLength', value: 'bad' }] }));
    await store.idle();
    expect(store.getSnapshot().shared).toEqual({ coreOnline: true, engine: 'codex', availableEngines: ['codex', 'ollama'], queueLength: 1, memoryStatus: 'ready' });
  });

  it('keeps at most maxRuns finished runs and can drop / clear', async () => {
    const store = new LiveChatStore({ maxRuns: 2 });
    for (const id of ['a', 'b', 'c']) {
      store.ingest(started(id, 0));
      store.ingest(env(id, 1, { type: 'RUN_FINISHED', threadId: 't', runId: id }));
    }
    await store.idle();
    expect(store.getSnapshot().order).toEqual(['b', 'c']);
    store.dropRun('b');
    expect(store.getSnapshot().order).toEqual(['c']);
    store.clear();
    expect(store.getSnapshot().order).toEqual([]);
  });

  it('createRowRefResolver finds the event in common columns', async () => {
    const ev = { type: 'RUN_FINISHED' };
    expect(await createRowRefResolver(async () => ({ id: 1, event: ev }))({ table: 't', id: '1' })).toBe(ev);
    expect(await createRowRefResolver(async () => ({ payload: ev }))({ table: 't', id: '1' })).toBe(ev);
    expect(await createRowRefResolver(async () => ev)({ table: 't', id: '1' })).toBe(ev);
    expect(await createRowRefResolver(async () => ({ foo: 1 }))({ table: 't', id: '1' })).toBeNull();
    expect(await createRowRefResolver(async () => null)({ table: 't', id: '1' })).toBeNull();
  });
});

describe('chat view reconciliation', () => {
  const msg = (over: Partial<Message>): Message => ({
    id: 'm',
    user_id: 'u',
    conversation_id: 'conv-1',
    role: 'agent',
    content: '',
    engine: null,
    device_id: null,
    run_id: null,
    status: 'complete',
    surface_ids: [],
    attachment_transfer_ids: [],
    created_at: '2026-12-05T10:00:00Z',
    updated_at: '2026-12-05T10:00:00Z',
    ...over,
  });
  const job = (over: Partial<AgentJob>): AgentJob =>
    ({ id: 'j', message_id: 'u1', status: 'queued', error: null, kind: 'chat', ...over }) as AgentJob;

  const liveRun = async (events: Record<string, unknown>[]) => {
    const store = new LiveChatStore();
    events.forEach((e, i) => store.ingest(env('r1', i, e)));
    await store.idle();
    return store.getSnapshot();
  };

  it('shows a streaming run that has no persisted message yet as a trailing bubble', async () => {
    const snap = await liveRun([
      { type: 'RUN_STARTED', threadId: 'conv-1', runId: 'r1' },
      { type: 'TEXT_MESSAGE_START', messageId: 'x', role: 'assistant' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'x', delta: '생각 중' },
      { type: 'TOOL_CALL_START', toolCallId: 'c', toolCallName: 'list_todos' },
    ]);
    const items = buildChatItems({ messages: [msg({ id: 'u1', role: 'user', content: 'q' })], surfaceRows: [], runs: snap.runs, runOrder: snap.order, jobs: [job({ status: 'running' })] });
    expect(items.map((i) => i.key)).toEqual(['u1', 'run:r1']);
    expect(items[0]).toMatchObject({ delivery: 'running' });
    expect(items[1]).toMatchObject({ role: 'agent', text: '생각 중', status: 'streaming', live: true, runId: 'r1' });
    expect(items[1]?.toolCalls).toEqual([{ id: 'c', name: 'list_todos', status: 'running' }]);
  });

  it('prefers the persisted message once complete, keeps live tool calls', async () => {
    const snap = await liveRun([
      { type: 'RUN_STARTED', threadId: 'conv-1', runId: 'r1' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'x', delta: 'draft' },
      { type: 'TOOL_CALL_START', toolCallId: 'c', toolCallName: 'n' },
      { type: 'TOOL_CALL_RESULT', toolCallId: 'c', messageId: 'q', content: 'r' },
      { type: 'RUN_FINISHED', threadId: 'conv-1', runId: 'r1' },
    ]);
    const items = buildChatItems({ messages: [msg({ id: 'a1', run_id: 'r1', content: '최종 답변' })], surfaceRows: [], runs: snap.runs, runOrder: snap.order, jobs: [] });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: 'a1', text: '최종 답변', live: false, status: 'complete' });
    expect(items[0]?.toolCalls[0]).toMatchObject({ name: 'n', status: 'done', detail: 'r' });
  });

  it('shows live text while the persisted row is still streaming (and not older text)', async () => {
    const snap = await liveRun([
      { type: 'RUN_STARTED', threadId: 'conv-1', runId: 'r1' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'x', delta: '12345' },
    ]);
    const mk = (content: string) => buildChatItems({ messages: [msg({ id: 'a1', run_id: 'r1', status: 'streaming', content })], surfaceRows: [], runs: snap.runs, runOrder: snap.order, jobs: [] })[0];
    expect(mk('12')).toMatchObject({ text: '12345', live: true });
    expect(mk('1234567')).toMatchObject({ text: '1234567', live: false });
  });

  it('late joiners rebuild surfaces from persisted ui_surfaces rows (GUI-12)', () => {
    const row = { message_id: 'a1', surface_id: 's1', operations: ops('s1', '저장됨'), data_model: { n: 1 }, created_at: 'x' } as unknown as UiSurface;
    const store = surfaceStoreFromRows([row]);
    expect(store?.getSurface('s1')?.dataModel).toEqual({ n: 1 });
    const items = buildChatItems({ messages: [msg({ id: 'a1', surface_ids: ['s1'] })], surfaceRows: [row], runs: {}, runOrder: [], jobs: [] });
    expect(items[0]?.surfaces).not.toBeNull();
    expect(items[0]?.surfaceIds).toEqual(['s1']);
    expect(surfaceStoreFromRows([])).toBeNull();
  });

  it('a user message without its own file ids takes them from the job payload', () => {
    const run = (m: Partial<Message>, j: Partial<AgentJob>) =>
      buildChatItems({ messages: [msg({ id: 'u1', role: 'user', ...m })], surfaceRows: [], runs: {}, runOrder: [], jobs: [job(j)] })[0];
    expect(run({}, { payload: { prompt: 'q', attachment_transfer_ids: ['t1', 7, 't2'] } })?.attachmentTransferIds).toEqual(['t1', 't2']);
    expect(run({ attachment_transfer_ids: ['own'] }, { payload: { attachment_transfer_ids: ['t1'] } })?.attachmentTransferIds).toEqual(['own']);
    expect(run({}, { payload: { prompt: 'q' } })?.attachmentTransferIds).toBeUndefined();
  });

  it('failed jobs surface their error on the user message', () => {
    const items = buildChatItems({ messages: [msg({ id: 'u1', role: 'user' })], surfaceRows: [], runs: {}, runOrder: [], jobs: [job({ status: 'failed', error: 'engine missing' })] });
    expect(items[0]).toMatchObject({ delivery: 'failed', error: 'engine missing' });
  });

  it('queue state: offline notice only when queued jobs wait for an offline Core (4.4)', () => {
    const jobs = [job({ status: 'queued' }), job({ status: 'queued' }), job({ status: 'running' }), job({ status: 'done' })];
    expect(deriveQueueState(jobs, false)).toEqual({ queued: 2, running: 1, offlineNotice: true });
    expect(deriveQueueState(jobs, true).offlineNotice).toBe(false);
    expect(deriveQueueState([job({ status: 'done' })], false).offlineNotice).toBe(false);
  });
});

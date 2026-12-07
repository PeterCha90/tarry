import { describe, expect, it, vi } from 'vitest';
import { exceedsBroadcastLimit, parseAguiPayload, SharedStateSchema, SeqReorderBuffer, type AguiBroadcastPayload, type AguiEnvelope } from '@tarry/shared';
import { EventHub, RunEmitter, StateEmitter, shrinkEnvelope } from '../src/agui/hub.js';
import { nullLogger } from '../src/log.js';
import { MemoryStatusEmitter } from '../src/status.js';
import { SharedStateManager } from '../src/state.js';
import { expectValidAgui, recordingEmitter } from './helpers/recording.js';

describe('RunEmitter', () => {
  it('numbers envelopes per run and keeps AG-UI invariants', () => {
    const { emitter, envelopes, types } = recordingEmitter();
    emitter.runStarted();
    emitter.appendText('안녕');
    emitter.appendText('하세요');
    emitter.toolStart('t1', 'create_todo');
    emitter.toolArgs('t1', '{"title":');
    emitter.toolArgs('t1', '"x"}');
    emitter.toolEnd('t1');
    emitter.toolResult('t1', '{"id":1}');
    emitter.appendText('끝');
    emitter.runFinished({ ok: true });
    expect(types()).toEqual([
      'RUN_STARTED',
      'TEXT_MESSAGE_START',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_END',
      'TOOL_CALL_START',
      'TOOL_CALL_ARGS',
      'TOOL_CALL_ARGS',
      'TOOL_CALL_END',
      'TOOL_CALL_RESULT',
      'TEXT_MESSAGE_START',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_END',
      'RUN_FINISHED',
    ]);
    expect(envelopes.map((e) => e.seq)).toEqual([...envelopes.keys()]);
    expect(new Set(envelopes.map((e) => e.runId))).toEqual(new Set(['run-1']));
    expect(expectValidAgui(envelopes)).toEqual([]);
    expect(emitter.fullText).toBe('안녕하세요\n\n끝');
    // every envelope survives the shared parser used by the clients
    for (const e of envelopes) expect(parseAguiPayload(JSON.parse(JSON.stringify(e)))).toMatchObject({ ok: true });
  });

  it('uses one messageId for all text of the run and the thread id on RUN_*', () => {
    const { emitter, envelopes } = recordingEmitter({ runId: 'r', threadId: 'conv-1', messageId: 'agent-msg' });
    emitter.runStarted();
    emitter.appendText('a');
    emitter.toolCall('t', 'x', {});
    emitter.appendText('b');
    emitter.runFinished();
    const ev = envelopes.map((e) => e.event as any);
    expect(ev.filter((e) => e.type.startsWith('TEXT_MESSAGE')).every((e) => e.messageId === 'agent-msg')).toBe(true);
    expect(ev[0]).toMatchObject({ type: 'RUN_STARTED', threadId: 'conv-1', runId: 'r' });
    expect(ev.at(-1)).toMatchObject({ type: 'RUN_FINISHED', threadId: 'conv-1', runId: 'r' });
  });

  it('closes open text on error and ignores events after the run ended', () => {
    const { emitter, types } = recordingEmitter();
    emitter.runStarted();
    emitter.appendText('부분 답변');
    emitter.runError('엔진 오류', 'failed');
    emitter.appendText('late');
    emitter.runFinished();
    expect(types()).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END', 'RUN_ERROR']);
    expect(emitter.isFinished).toBe(true);
  });
});

describe('EventHub', () => {
  it('broadcasts in order even when the broadcaster is slow, and gives SSE listeners the full event', async () => {
    const sent: number[] = [];
    const local: number[] = [];
    const hub = new EventHub(
      {
        send: async (p) => {
          await new Promise((r) => setTimeout(r, (p as AguiEnvelope).seq === 0 ? 30 : 1));
          sent.push((p as AguiEnvelope).seq);
        },
      },
      nullLogger,
    );
    hub.onEnvelope((e) => local.push(e.seq));
    const em = new RunEmitter(hub, { runId: 'r', threadId: 't', messageId: 'm' });
    em.runStarted();
    em.appendText('a');
    em.appendText('b');
    expect(local).toEqual([0, 1, 2, 3]); // SSE is immediate
    await hub.flush();
    expect(sent).toEqual([0, 1, 2, 3]);
  });

  it('sends events over 200 KB by reference and keeps the full event for local SSE', async () => {
    const sent: AguiBroadcastPayload[] = [];
    const local: AguiEnvelope[] = [];
    const hub = new EventHub({ send: async (p) => void sent.push(p) }, nullLogger);
    hub.onEnvelope((e) => local.push(e));
    const em = new RunEmitter(hub, { runId: 'r', threadId: 't', messageId: 'm' });
    const big = { surfaceId: 's', operations: ['x'.repeat(300 * 1024)], dataModel: {} };
    em.surfaceSnapshot(big, async () => ({ table: 'ui_surfaces', id: 'row-1' }));
    em.surfaceSnapshot({ surfaceId: 'small', operations: [], dataModel: {} }, async () => ({ table: 'ui_surfaces', id: 'never' }));
    await hub.flush();
    expect(exceedsBroadcastLimit(local[0] as AguiEnvelope)).toBe(true);
    expect(sent[0]).toEqual({ runId: 'r', seq: 0, ref: { table: 'ui_surfaces', id: 'row-1' } });
    expect((sent[1] as AguiEnvelope).event).toMatchObject({ type: 'ACTIVITY_SNAPSHOT' }); // small ones stay inline
    expect(parseAguiPayload(sent[0])).toMatchObject({ ok: true });
  });

  it('stores oversized events without their own ref provider in the blob store and sends the ref', async () => {
    const sent: AguiBroadcastPayload[] = [];
    const stored: AguiEnvelope[] = [];
    const hub = new EventHub({ send: async (p) => void sent.push(p) }, nullLogger);
    hub.setBlobStore(async (env) => (stored.push(env), { table: 'agui_event_blobs', id: 'blob-1' }));
    const em = new RunEmitter(hub, { runId: 'r', threadId: 't', messageId: 'm' });
    em.toolStart('t', 'read');
    em.toolResult('t', 'x'.repeat(300 * 1024));
    await hub.flush();
    const last = sent.at(-1) as AguiBroadcastPayload;
    expect(last).toMatchObject({ runId: 'r', ref: { table: 'agui_event_blobs', id: 'blob-1' } });
    expect(stored).toHaveLength(1);
    expect(parseAguiPayload(last)).toMatchObject({ ok: true });
  });

  it('falls back to truncation when the blob store fails', async () => {
    const sent: AguiBroadcastPayload[] = [];
    const hub = new EventHub({ send: async (p) => void sent.push(p) }, nullLogger);
    hub.setBlobStore(async () => Promise.reject(new Error('db down')));
    const em = new RunEmitter(hub, { runId: 'r', threadId: 't', messageId: 'm' });
    em.toolStart('t', 'read');
    em.toolResult('t', 'x'.repeat(300 * 1024));
    await hub.flush();
    expect(((sent.at(-1) as AguiEnvelope).event as any).content).toContain('[잘림]');
  });

  it('truncates (instead of dropping) oversized events that have no DB home', async () => {
    const sent: AguiBroadcastPayload[] = [];
    const hub = new EventHub({ send: async (p) => void sent.push(p) }, nullLogger);
    const em = new RunEmitter(hub, { runId: 'r', threadId: 't', messageId: 'm' });
    em.toolStart('t', 'read');
    em.toolResult('t', 'あ'.repeat(200_000)); // 600 KB
    await hub.flush();
    const last = sent.at(-1) as AguiEnvelope;
    expect(exceedsBroadcastLimit(last)).toBe(false);
    expect((last.event as any).content).toContain('[잘림]');
  });

  it('survives a failing broadcaster (the run continues)', async () => {
    const hub = new EventHub({ send: async () => Promise.reject(new Error('socket closed')) }, nullLogger);
    const em = new RunEmitter(hub, { runId: 'r', threadId: 't', messageId: 'm' });
    em.runStarted();
    await expect(hub.flush()).resolves.toBeUndefined();
  });

  it('shrinkEnvelope keeps small events untouched', () => {
    const e = { runId: 'r', seq: 0, event: { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'hi' } } as unknown as AguiEnvelope;
    expect(shrinkEnvelope(e, 200 * 1024)).toEqual(e);
  });
});

describe('shared state', () => {
  it('starts every snapshot as its own epoch so late joiners can sync (seq 0)', () => {
    const hub = new EventHub(null, nullLogger);
    const st = new StateEmitter(hub);
    const status = new MemoryStatusEmitter();
    const mgr = new SharedStateManager(st, status);
    mgr.update({ coreOnline: true, engine: 'ollama' });
    mgr.snapshot();
    const e1 = st.replay();
    expect(e1).toHaveLength(1);
    expect(e1[0]!.seq).toBe(0);
    expect((e1[0]!.event as any).type).toBe('STATE_SNAPSHOT');
    expect(SharedStateSchema.safeParse((e1[0]!.event as any).snapshot).success).toBe(true);

    mgr.update({ queueLength: 2 });
    const e2 = st.replay();
    expect(e2.map((e) => e.seq)).toEqual([0, 1]);
    expect((e2[1]!.event as any)).toMatchObject({ type: 'STATE_DELTA', delta: [{ op: 'replace', path: '/queueLength', value: 2 }] });

    const firstRun = e1[0]!.runId;
    mgr.snapshot();
    expect(st.replay()).toHaveLength(1);
    expect(st.replay()[0]!.runId).not.toBe(firstRun);
  });

  it('emits deltas only for changed fields and mirrors state to the host', () => {
    const hub = new EventHub(null, nullLogger);
    const status = new MemoryStatusEmitter();
    const mgr = new SharedStateManager(new StateEmitter(hub), status);
    mgr.update({ memoryStatus: 'ready', engine: null });
    expect(status.lines).toHaveLength(1);
    mgr.update({ memoryStatus: 'ready' }); // unchanged
    expect(status.lines).toHaveLength(1);
    mgr.update({ availableEngines: ['claude-code', 'ollama'] });
    expect(status.lines.at(-1)).toMatchObject({ type: 'state', state: { memoryStatus: 'ready', availableEngines: ['claude-code', 'ollama'] } });
  });

  it('reorders correctly with the shared SeqReorderBuffer', () => {
    const buf = new SeqReorderBuffer<{ seq: number }>();
    expect(buf.push({ seq: 1 })).toEqual([]);
    expect(buf.push({ seq: 0 }).map((x) => x.seq)).toEqual([0, 1]);
  });
});

describe('RunEmitter delta coalescing (fewer Realtime messages)', () => {
  const setup = (coalesceMs: number) => {
    const envelopes: AguiEnvelope[] = [];
    const hub = new EventHub({ send: async () => undefined }, nullLogger);
    hub.onEnvelope((e) => envelopes.push(e));
    const em = new RunEmitter(hub, { runId: 'r', threadId: 't', messageId: 'm' }, { coalesceMs });
    const ev = () => envelopes.map((e) => e.event as { type: string; delta?: string });
    return { em, envelopes, ev };
  };

  it('merges text deltas that arrive within the window into one event', () => {
    vi.useFakeTimers();
    try {
      const { em, envelopes, ev } = setup(100);
      em.runStarted();
      for (const d of ['안', '녕', '하', '세', '요']) em.appendText(d);
      expect(ev().map((e) => e.type)).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START']); // content waits
      vi.advanceTimersByTime(100);
      expect(ev().map((e) => e.type)).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT']);
      expect(ev()[2]?.delta).toBe('안녕하세요');
      expect(em.fullText).toBe('안녕하세요'); // persisted text is never delayed
      expect(envelopes.map((e) => e.seq)).toEqual([0, 1, 2]); // no gaps for the reorder buffer
    } finally {
      vi.useRealTimers();
    }
  });

  it('flushes pending text before any other event, so order is unchanged', () => {
    vi.useFakeTimers();
    try {
      const { em, envelopes, ev } = setup(100);
      em.runStarted();
      em.appendText('일정을 ');
      em.appendText('만들게요');
      em.toolStart('t1', 'create_event');
      em.toolArgs('t1', '{"title":');
      em.toolArgs('t1', '"치과"}');
      em.toolEnd('t1');
      em.runFinished();
      expect(ev().map((e) => e.type)).toEqual([
        'RUN_STARTED',
        'TEXT_MESSAGE_START',
        'TEXT_MESSAGE_CONTENT',
        'TEXT_MESSAGE_END',
        'TOOL_CALL_START',
        'TOOL_CALL_ARGS',
        'TOOL_CALL_END',
        'RUN_FINISHED',
      ]);
      expect(ev()[2]?.delta).toBe('일정을 만들게요');
      expect(ev()[5]?.delta).toBe('{"title":"치과"}');
      expect(expectValidAgui(envelopes)).toEqual([]);
      vi.advanceTimersByTime(500);
      expect(envelopes).toHaveLength(8); // nothing left over for the timer
    } finally {
      vi.useRealTimers();
    }
  });

  it('flushes early when a coalesced delta gets large', () => {
    vi.useFakeTimers();
    try {
      const { em, ev } = setup(100);
      em.appendText('x'.repeat(5_000));
      em.appendText('y'.repeat(5_000));
      expect(ev().filter((e) => e.type === 'TEXT_MESSAGE_CONTENT')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('emits every delta at once when coalescing is off (the default)', () => {
    const { em, ev } = setup(0);
    em.appendText('a');
    em.appendText('b');
    expect(ev().filter((e) => e.type === 'TEXT_MESSAGE_CONTENT').map((e) => e.delta)).toEqual(['a', 'b']);
  });
});

import { describe, expect, it } from 'vitest';
import {
  AGUI_BROADCAST_EVENT,
  SeqReorderBuffer,
  SharedStateSchema,
  exceedsBroadcastLimit,
  isRefEnvelope,
  parseAguiPayload,
  userChannel,
  wrapEvent,
} from './realtime.js';
import { EventType } from './agui.js';
import { isCoreOnline } from './core-online.js';

describe('realtime', () => {
  it('channel + event names', () => {
    expect(userChannel('abc')).toBe('user:abc');
    expect(AGUI_BROADCAST_EVENT).toBe('agui');
  });

  it('parses an inline envelope', () => {
    const env = wrapEvent('run1', 3, { type: EventType.RUN_STARTED, threadId: 't', runId: 'run1' });
    const r = parseAguiPayload(JSON.parse(JSON.stringify(env)));
    expect(r.ok).toBe(true);
    if (r.ok) expect(isRefEnvelope(r.value)).toBe(false);
  });

  it('parses a text delta envelope', () => {
    const r = parseAguiPayload({
      runId: 'r',
      seq: 1,
      event: { type: EventType.TEXT_MESSAGE_CONTENT, messageId: 'm', delta: '안녕' },
    });
    expect(r.ok).toBe(true);
  });

  it('parses a ref envelope', () => {
    const r = parseAguiPayload({ runId: 'r', seq: 4, ref: { table: 'ui_surfaces', id: 'x' } });
    expect(r.ok && isRefEnvelope(r.value)).toBe(true);
  });

  it('rejects malformed payloads', () => {
    expect(parseAguiPayload({ runId: 'r', seq: -1, event: {} }).ok).toBe(false);
    expect(parseAguiPayload({ runId: 'r', seq: 1, event: { type: 'NOPE' } }).ok).toBe(false);
    expect(parseAguiPayload(null).ok).toBe(false);
    expect(parseAguiPayload({ runId: 'r', seq: 1, ref: { table: '' , id: 'x' } }).ok).toBe(false);
  });

  it('detects >200KB envelopes (counting UTF-8 bytes)', () => {
    const small = wrapEvent('r', 0, { type: EventType.TEXT_MESSAGE_CONTENT, messageId: 'm', delta: 'hi' });
    expect(exceedsBroadcastLimit(small)).toBe(false);
    const big = wrapEvent('r', 0, { type: EventType.TEXT_MESSAGE_CONTENT, messageId: 'm', delta: '한'.repeat(80_000) });
    expect(exceedsBroadcastLimit(big)).toBe(true); // 240 KB in UTF-8, 80k chars
  });

  it('SeqReorderBuffer releases in order and drops duplicates', () => {
    const b = new SeqReorderBuffer<{ seq: number }>();
    expect(b.push({ seq: 1 })).toEqual([]);
    expect(b.push({ seq: 2 })).toEqual([]);
    expect(b.push({ seq: 0 }).map((x) => x.seq)).toEqual([0, 1, 2]);
    expect(b.push({ seq: 1 })).toEqual([]);
    expect(b.nextSeq).toBe(3);
    expect(b.pendingCount).toBe(0);
  });

  it('shared state schema', () => {
    const ok = SharedStateSchema.safeParse({
      coreOnline: true,
      engine: 'claude-code',
      availableEngines: ['claude-code', 'ollama'],
      queueLength: 2,
      memoryStatus: 'ready',
    });
    expect(ok.success).toBe(true);
    expect(SharedStateSchema.safeParse({ coreOnline: 'yes' }).success).toBe(false);
  });
});

describe('isCoreOnline', () => {
  const now = Date.parse('2026-12-05T10:00:00Z');
  it('boundaries at 90s', () => {
    expect(isCoreOnline('2026-12-05T09:59:30Z', now)).toBe(true);
    expect(isCoreOnline('2026-12-05T09:58:30Z', now)).toBe(true); // exactly 90s
    expect(isCoreOnline('2026-12-05T09:58:29Z', now)).toBe(false);
  });
  it('null / invalid => offline', () => {
    expect(isCoreOnline(null, now)).toBe(false);
    expect(isCoreOnline(undefined, now)).toBe(false);
    expect(isCoreOnline('garbage', now)).toBe(false);
  });
  it('future last_seen (clock skew) counts as online', () => {
    expect(isCoreOnline('2026-12-05T10:00:10Z', now)).toBe(true);
  });
});

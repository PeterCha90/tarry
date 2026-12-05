import { EventSchemas, type AguiEnvelope } from '@tarry/shared';
import { EventHub, RunEmitter } from '../../src/agui/hub.js';
import type { AdapterSink } from '../../src/engines/types.js';
import { nullLogger } from '../../src/log.js';

/** Sink that records every call; used to assert what an adapter reported. */
export class RecordingSink implements AdapterSink {
  calls: Array<[string, ...unknown[]]> = [];
  text = '';
  appendText(d: string) {
    this.text += d;
    this.calls.push(['text', d]);
  }
  toolStart(id: string, name: string) {
    this.calls.push(['toolStart', id, name]);
  }
  toolArgs(id: string, d: string) {
    this.calls.push(['toolArgs', id, d]);
  }
  toolEnd(id: string) {
    this.calls.push(['toolEnd', id]);
  }
  toolResult(id: string, c: string) {
    this.calls.push(['toolResult', id, c]);
  }
  toolCall(id: string, name: string, args: unknown, result?: string) {
    this.calls.push(['toolCall', id, name, args, result]);
  }
  kinds() {
    return this.calls.map((c) => c[0]);
  }
  of(kind: string) {
    return this.calls.filter((c) => c[0] === kind);
  }
}

/** A hub + emitter that collect the envelopes they publish. */
export function recordingEmitter(ids = { runId: 'run-1', threadId: 'thread-1', messageId: 'msg-1' }) {
  const envelopes: AguiEnvelope[] = [];
  const sent: unknown[] = [];
  const hub = new EventHub({ send: async (p) => void sent.push(p) }, nullLogger);
  hub.onEnvelope((e) => envelopes.push(e));
  const emitter = new RunEmitter(hub, ids);
  return { hub, emitter, envelopes, sent, types: () => envelopes.map((e) => (e.event as { type: string }).type) };
}

/** Every envelope must satisfy the official AG-UI zod schemas. */
export function expectValidAgui(envelopes: AguiEnvelope[]): string[] {
  const problems: string[] = [];
  for (const e of envelopes) {
    const r = EventSchemas.safeParse(e.event);
    if (!r.success) problems.push(`seq ${e.seq}: ${r.error.message.slice(0, 200)}`);
  }
  return problems;
}

export function lines(text: string): string[] {
  return text.split('\n').filter((l) => l.trim() !== '');
}

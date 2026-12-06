import { z } from 'zod';
import type { Event } from '@ag-ui/core';
import { EventSchemas } from '@ag-ui/core/schemas';
import { EngineSchema, MemoryStatusSchema } from './entities.js';

/** Private broadcast channel for a user. */
export function userChannel(userId: string): string {
  return `user:${userId}`;
}

/** Broadcast event name carrying AG-UI events. */
export const AGUI_BROADCAST_EVENT = 'agui';

/** Events larger than this are stored in DB and broadcast as a ref. */
export const MAX_BROADCAST_BYTES = 200 * 1024;

/** Inline envelope: one AG-UI event for a run, ordered by seq. */
export const AguiEnvelopeSchema = z.object({
  runId: z.string().min(1),
  seq: z.number().int().nonnegative(),
  event: EventSchemas,
});
export type AguiEnvelope = { runId: string; seq: number; event: Event };

/** Ref envelope: event body lives in DB (`table`/`id`). */
export const AguiRefEnvelopeSchema = z.object({
  runId: z.string().min(1),
  seq: z.number().int().nonnegative(),
  ref: z.object({ table: z.string().min(1), id: z.string().min(1) }),
});
export type AguiRefEnvelope = z.infer<typeof AguiRefEnvelopeSchema>;

export type AguiBroadcastPayload = AguiEnvelope | AguiRefEnvelope;

export type ParseResult =
  | { ok: true; value: AguiBroadcastPayload }
  | { ok: false; error: string };

/** Parse an incoming broadcast payload (inline or ref). */
export function parseAguiPayload(input: unknown): ParseResult {
  if (input && typeof input === 'object' && 'ref' in input) {
    const r = AguiRefEnvelopeSchema.safeParse(input);
    return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
  }
  const r = AguiEnvelopeSchema.safeParse(input);
  return r.success
    ? { ok: true, value: r.data as AguiEnvelope }
    : { ok: false, error: z.prettifyError(r.error) };
}

export function isRefEnvelope(p: AguiBroadcastPayload): p is AguiRefEnvelope {
  return 'ref' in p;
}

/** Build the inline envelope. Check `exceedsBroadcastLimit` before broadcasting. */
export function wrapEvent(runId: string, seq: number, event: Event): AguiEnvelope {
  return { runId, seq, event };
}

/** True when the envelope must be sent as a ref instead of inline. */
export function exceedsBroadcastLimit(envelope: AguiEnvelope, maxBytes = MAX_BROADCAST_BYTES): boolean {
  return utf8ByteLength(JSON.stringify(envelope)) > maxBytes;
}

function utf8ByteLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/**
 * Reorders envelopes of a single run by seq. Push envelopes in any order;
 * `push` returns the events that are now releasable in order.
 */
export class SeqReorderBuffer<T extends { seq: number }> {
  private next: number;
  private pending = new Map<number, T>();
  constructor(startSeq = 0) {
    this.next = startSeq;
  }
  push(item: T): T[] {
    if (item.seq < this.next) return []; // duplicate / already delivered
    this.pending.set(item.seq, item);
    const out: T[] = [];
    for (let v = this.pending.get(this.next); v; v = this.pending.get(this.next)) {
      this.pending.delete(this.next);
      out.push(v);
      this.next++;
    }
    return out;
  }
  get nextSeq(): number {
    return this.next;
  }
  get pendingCount(): number {
    return this.pending.size;
  }
}

/** Shared state carried by STATE_SNAPSHOT. */
export const SharedStateSchema = z.object({
  coreOnline: z.boolean(),
  engine: EngineSchema.nullable(),
  availableEngines: z.array(EngineSchema),
  queueLength: z.number().int().nonnegative(),
  memoryStatus: MemoryStatusSchema,
});
export type SharedState = z.infer<typeof SharedStateSchema>;

export const INITIAL_SHARED_STATE: SharedState = {
  coreOnline: false,
  engine: null,
  availableEngines: [],
  queueLength: 0,
  memoryStatus: 'unavailable',
};

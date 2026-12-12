import { env } from 'cloudflare:workers';
import { createScheduledController, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { runCleanup } from '../src/cleanup.js';
import type { AckResult, TransferInfo } from '../src/protocol.js';
import { call, FakeSupabase, principal, tokenFor, waitFor } from './helpers.js';

let supabase: FakeSupabase;
beforeEach(() => {
  supabase = new FakeSupabase();
  supabase.install();
});
afterEach(() => vi.restoreAllMocks());

const HOUR = 3600 * 1000;

async function uploadTo(p: ReturnType<typeof principal>, size = 100) {
  const res = await call('/files', { token: await tokenFor(p), body: new Uint8Array(size).fill(3), headers: { 'x-tarry-file-name': 'a.bin' } });
  expect(res.status).toBe(201);
  return (await res.json()) as TransferInfo;
}

describe('TTL cleanup (FILE-4 / FILE-5)', () => {
  it('keeps partially acked transfers until 48 h, then deletes them and marks them expired', async () => {
    const a = principal();
    const b = principal(a.userId);
    const c = principal(a.userId);
    supabase.devices.set(a.userId, [a.deviceId, b.deviceId, c.deviceId]);
    const info = await uploadTo(a);
    const ack = await call(`/files/${info.id}/ack`, { method: 'POST', token: await tokenFor(b) });
    expect(((await ack.json()) as AckResult).pending_device_ids).toEqual([c.deviceId]);

    // 47 h later: untouched.
    const early = await runCleanup(env, Date.now() + 47 * HOUR);
    expect(early.expired).toBe(0);
    expect((await env.RELAY_BUCKET.list({ prefix: `${a.userId}/` })).objects).toHaveLength(1);
    expect((await call(`/files/${info.id}`, { token: await tokenFor(c) })).status).toBe(200);

    // 49 h later: gone, even though C never acked.
    const late = await runCleanup(env, Date.now() + 49 * HOUR);
    expect(late.expired).toBeGreaterThanOrEqual(1);
    expect((await env.RELAY_BUCKET.list({ prefix: `${a.userId}/` })).objects).toHaveLength(0);

    // Devices that missed it are told "expired" (FILE-5), not "not found".
    const dl = await call(`/files/${info.id}`, { token: await tokenFor(c) });
    expect(dl.status).toBe(410);
    expect(((await dl.json()) as { error: string }).error).toBe('expired');
    const lateAck = await call(`/files/${info.id}/ack`, { method: 'POST', token: await tokenFor(c) });
    expect(lateAck.status).toBe(410);

    // Supabase row: expires_at is in the past relative to the sweep and C is still not in acked ids.
    const row = await waitFor(() => {
      const r = supabase.fileTransfers.get(info.id);
      return r && Date.parse(r.expires_at) <= Date.parse(info.expires_at) + 1 && r.acked_device_ids.includes(b.deviceId) ? r : undefined;
    });
    expect(row.acked_device_ids).not.toContain(c.deviceId);
    expect(row.user_id).toBe(a.userId);
  });

  it('removes orphaned objects that have no tracker state and ignores backups', async () => {
    const userId = crypto.randomUUID();
    await env.RELAY_BUCKET.put(`${userId}/${crypto.randomUUID()}`, new Uint8Array(5));
    await env.RELAY_BUCKET.put('junk-key', new Uint8Array(5));
    await env.BACKUP_BUCKET.put(`${userId}/${crypto.randomUUID()}`, new Uint8Array(5));
    const res = await runCleanup(env, Date.now() + 100 * HOUR);
    expect(res.expired).toBeGreaterThanOrEqual(2);
    expect((await env.RELAY_BUCKET.list({ prefix: userId })).objects).toHaveLength(0);
    expect((await env.BACKUP_BUCKET.list({ prefix: userId })).objects).toHaveLength(1);
  });

  it('is wired to the hourly scheduled handler', async () => {
    const userId = crypto.randomUUID();
    await env.RELAY_BUCKET.put(`${userId}/${crypto.randomUUID()}`, new Uint8Array(5));
    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController({ cron: '0 * * * *', scheduledTime: new Date() }), env, ctx);
    await waitOnExecutionContext(ctx);
    // Fresh object survives a real-time sweep.
    expect((await env.RELAY_BUCKET.list({ prefix: userId })).objects).toHaveLength(1);
  });
});

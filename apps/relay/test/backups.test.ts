import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackupInfo } from '../src/protocol.js';
import { bytes, call, FakeSupabase, principal, sleep, tokenFor, waitFor } from './helpers.js';

let supabase: FakeSupabase;
beforeEach(() => {
  supabase = new FakeSupabase();
  supabase.install();
});
afterEach(() => vi.restoreAllMocks());

async function backup(p: ReturnType<typeof principal>, data: Uint8Array) {
  const res = await call('/backups', { token: await tokenFor(p), body: data });
  expect(res.status).toBe(201);
  return (await res.json()) as BackupInfo;
}

describe('memory backups', () => {
  it('uploads, lists newest first, downloads and deletes', async () => {
    const p = principal();
    const first = await backup(p, bytes(100, 1));
    await sleep(5);
    const second = await backup(p, bytes(200, 2));

    const list = (await (await call('/backups', { token: await tokenFor(p) })).json()) as { backups: BackupInfo[] };
    expect(list.backups.map((b) => b.id)).toEqual([second.id, first.id]);
    expect(list.backups[0]?.size).toBe(200);

    const dl = await call(`/backups/${first.id}`, { token: await tokenFor(p) });
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(bytes(100, 1));

    await waitFor(() => supabase.backups.get(first.id));
    expect(supabase.backups.get(first.id)).toMatchObject({ user_id: p.userId, size: 100, r2_key: `${p.userId}/${first.id}` });

    const del = await call(`/backups/${first.id}`, { method: 'DELETE', token: await tokenFor(p) });
    expect(del.status).toBe(204);
    expect((await call(`/backups/${first.id}`, { token: await tokenFor(p) })).status).toBe(404);
    expect((await call(`/backups/${first.id}`, { method: 'DELETE', token: await tokenFor(p) })).status).toBe(404);
    await waitFor(() => !supabase.backups.has(first.id));
  });

  it('keeps only the last 7 per user (MEM-13) and mirrors the deletions', async () => {
    const p = principal();
    const ids: string[] = [];
    for (let i = 0; i < 9; i++) {
      ids.push((await backup(p, bytes(10 + i, i))).id);
      await sleep(4);
    }
    const list = (await (await call('/backups', { token: await tokenFor(p) })).json()) as { backups: BackupInfo[] };
    expect(list.backups).toHaveLength(7);
    expect(list.backups.map((b) => b.id)).toEqual(ids.slice(2).reverse());
    expect((await env.BACKUP_BUCKET.list({ prefix: `${p.userId}/` })).objects).toHaveLength(7);
    await waitFor(() => supabase.backupDeletes.flatMap((d) => d.ids).length >= 2);
    expect(supabase.backupDeletes.flatMap((d) => d.ids).sort()).toEqual([ids[0], ids[1]].sort());
    expect(supabase.backupDeletes.every((d) => d.userId === p.userId)).toBe(true);
  });

  it('retention is per user', async () => {
    const a = principal();
    const b = principal();
    for (let i = 0; i < 8; i++) {
      await backup(a, bytes(5));
      await sleep(3);
    }
    await backup(b, bytes(5));
    const count = async (p: ReturnType<typeof principal>) =>
      ((await (await call('/backups', { token: await tokenFor(p) })).json()) as { backups: BackupInfo[] }).backups.length;
    expect(await count(a)).toBe(7);
    expect(await count(b)).toBe(1);
  });

  it('rejects oversized, empty and length-less backups', async () => {
    const p = principal();
    const token = await tokenFor(p);
    expect((await call('/backups', { token, body: bytes(4), contentLength: 100 * 1024 * 1024 + 1 })).status).toBe(413);
    expect((await call('/backups', { token, body: bytes(0), method: 'POST', contentLength: 0 })).status).toBe(400);
    expect((await env.BACKUP_BUCKET.list({ prefix: `${p.userId}/` })).objects).toHaveLength(0);
  });

  it('still succeeds when Supabase is down (best-effort mirror)', async () => {
    supabase.failures.push({ match: 'memory_backups', status: 500, remaining: 99 });
    const p = principal();
    const info = await backup(p, bytes(10));
    expect(info.size).toBe(10);
  });
});

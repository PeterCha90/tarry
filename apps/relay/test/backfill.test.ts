import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCleanup } from '../src/cleanup.js';
import type { Env } from '../src/env.js';
import { restoreFile } from '../src/files.js';
import { HttpError } from '../src/http.js';
import { RETAINED_EXPIRES_AT, type RelayClaims, type TransferInfo } from '../src/protocol.js';
import type { FileTransferRow } from '../src/supabase.js';
import { BASE, bytes, call, FakeSupabase, principal, tokenFor, uuid, waitFor, type Principal } from './helpers.js';

let supabase: FakeSupabase;
beforeEach(() => {
  supabase = new FakeSupabase();
  supabase.install();
});
afterEach(() => vi.restoreAllMocks());

const CUTOFF = '2027-01-31T00:00:00Z';

function account() {
  const p = principal();
  supabase.devices.set(p.userId, [p.deviceId, uuid()]);
  return p;
}
/** A 보관소 row whose blob the relay no longer has. */
function lost(p: Principal, opts: { size?: number; createdAt?: string } = {}) {
  const id = uuid();
  supabase.storageFiles.push({ userId: p.userId, transferId: id });
  if (opts.createdAt) {
    supabase.fileTransfers.set(id, { id, user_id: p.userId, size: opts.size ?? 100, created_at: opts.createdAt } as FileTransferRow);
  }
  return id;
}
const restore = async (p: Principal, id: string, data = bytes(100)) => call(`/files/${id}`, { token: await tokenFor(p), body: data });
const errorOf = async (res: Response) => [res.status, ((await res.json()) as { error: string }).error];
const exists = async (p: Principal, ids: unknown) =>
  call('/files/exists', { token: await tokenFor(p), body: JSON.stringify({ ids }), headers: { 'content-type': 'application/json' } });

/** Restores with a 150 byte quota that a 100 byte upload has already used up most of. */
async function restoreWhenFull(p: Principal, id: string) {
  const full: Env = { ...env, QUOTA_BYTES: '150', BACKFILL_BEFORE: CUTOFF };
  await env.RELAY_BUCKET.put(`${p.userId}/${uuid()}`, bytes(100));
  const claims: RelayClaims = { user_id: p.userId, device_id: p.deviceId, exp: 0 };
  const req = new Request(`${BASE}/files/${id}`, { method: 'POST', headers: { 'content-length': '100' }, body: bytes(100) });
  try {
    return (await restoreFile(req, full, claims, id)).status;
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    return err.status;
  }
}

describe('POST /files/exists', () => {
  it('returns only the ids the caller has no file for', async () => {
    const p = account();
    const other = account();
    const upload = async (who: Principal) =>
      ((await (await call('/files', { token: await tokenFor(who), body: bytes(10), headers: { 'x-tarry-retain': '1' } })).json()) as TransferInfo).id;
    const mine = await upload(p);
    const theirs = await upload(other);
    const unknown = uuid();
    const res = await exists(p, [mine, theirs, unknown]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ missing: [theirs, unknown] });
  });

  it('accepts 1000 ids and rejects none, 1001 and non-uuids', async () => {
    const p = account();
    expect((await exists(p, Array.from({ length: 1000 }, uuid))).status).toBe(200);
    expect((await exists(p, [])).status).toBe(400);
    expect((await exists(p, Array.from({ length: 1001 }, uuid))).status).toBe(400);
    expect((await exists(p, [uuid(), 'nope'])).status).toBe(400);
    expect((await exists(p, 'nope')).status).toBe(400);
  });
});

describe('POST /files/:id', () => {
  it('takes a missing file back under the same id, and keeps it', async () => {
    const p = account();
    const id = lost(p);
    const data = bytes(100, 42);
    const res = await restore(p, id, data);
    expect(res.status).toBe(200);
    const info = (await res.json()) as TransferInfo;
    expect(info).toMatchObject({ id, status: 'active', size: 100, expires_at: RETAINED_EXPIRES_AT });
    const got = await call(`/files/${id}`, { token: await tokenFor(p) });
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(data);
    await runCleanup(env, Date.now() + 1000 * 3600 * 1000);
    expect((await call(`/files/${id}`, { token: await tokenFor(p) })).status).toBe(200);
    await waitFor(() => supabase.fileTransfers.get(id)?.expires_at === RETAINED_EXPIRES_AT);
  });

  it('refuses a stored file, an unknown file and a different size', async () => {
    const p = account();
    const id = lost(p, { size: 100, createdAt: '2026-12-01T00:00:00.000Z' });
    expect(await errorOf(await restore(p, id, bytes(99)))).toEqual([409, 'size_mismatch']);
    expect((await restore(p, id)).status).toBe(200);
    expect(await errorOf(await restore(p, id))).toEqual([409, 'already_exists']);
    expect(await errorOf(await restore(p, uuid()))).toEqual([404, 'not_found']);
    // another account's row does not open the id
    expect(await errorOf(await restore(account(), lost(p)))).toEqual([404, 'not_found']);
  });

  it('answers 503 when the row cannot be looked up', async () => {
    const p = account();
    const id = lost(p);
    supabase.failures.push({ match: 'storage_files', status: 503, remaining: 1 });
    expect(await errorOf(await restore(p, id))).toEqual([503, 'upstream_unavailable']);
    expect(await env.RELAY_BUCKET.head(`${p.userId}/${id}`)).toBeNull();
  });

  it('of two devices sending at once, one wins and the file stays intact', async () => {
    const p = account();
    const id = lost(p);
    const results = await Promise.all([restore(p, id), restore(p, id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const got = await call(`/files/${id}`, { token: await tokenFor(p) });
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes(100));
  });

  it('ignores the quota for files sent before the cutoff, and only for those', async () => {
    const before = account();
    expect(await restoreWhenFull(before, lost(before, { createdAt: '2027-01-30T23:59:59.000Z' }))).toBe(200);
    const after = account();
    expect(await restoreWhenFull(after, lost(after, { createdAt: CUTOFF }))).toBe(507);
    const unrecorded = account();
    const id = lost(unrecorded);
    expect(await restoreWhenFull(unrecorded, id)).toBe(507);
    expect(await env.RELAY_BUCKET.head(`${unrecorded.userId}/${id}`)).toBeNull();
  });

  it('keeps the original date, so a file can be taken back a second time', async () => {
    const p = account();
    const createdAt = '2026-12-01T00:00:00.000Z';
    const id = lost(p, { createdAt });
    expect(((await (await restore(p, id)).json()) as TransferInfo).created_at).toBe(createdAt);
  });

  it('revives a transfer whose tracker is still marked expired', async () => {
    const p = account();
    const info = (await (await call('/files', { token: await tokenFor(p), body: bytes(100) })).json()) as TransferInfo;
    await waitFor(() => supabase.fileTransfers.get(info.id));
    await runCleanup(env, Date.now() + 49 * 3600 * 1000);
    expect((await call(`/files/${info.id}`, { token: await tokenFor(p) })).status).toBe(410);
    supabase.storageFiles.push({ userId: p.userId, transferId: info.id });
    expect((await restore(p, info.id)).status).toBe(200);
    expect((await call(`/files/${info.id}`, { token: await tokenFor(p) })).status).toBe(200);
  });
});

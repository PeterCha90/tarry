import { env } from 'cloudflare:workers';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCleanup } from '../src/cleanup.js';
import type { Env } from '../src/env.js';
import { trackerFor } from '../src/files.js';
import { RETAINED_EXPIRES_AT, type TransferInfo } from '../src/protocol.js';
import { bytes, call, FakeSupabase, principal, sleep, tokenFor, uuid, waitFor, type Principal } from './helpers.js';

let supabase: FakeSupabase;
beforeEach(() => {
  supabase = new FakeSupabase();
  supabase.install();
});
afterEach(() => vi.restoreAllMocks());

const HOUR = 3600 * 1000;

async function upload(p: Principal, retain: boolean, { referenced = retain } = {}) {
  supabase.devices.set(p.userId, [p.deviceId, uuid()]);
  const res = await call('/files', {
    token: await tokenFor(p),
    body: bytes(100),
    headers: retain ? { 'x-tarry-retain': '1' } : {},
  });
  expect(res.status).toBe(201);
  const info = (await res.json()) as TransferInfo;
  if (referenced) supabase.storageFiles.push({ userId: p.userId, transferId: info.id });
  await waitFor(() => supabase.fileTransfers.get(info.id));
  return info;
}

const status = async (p: Principal, id: string) => (await call(`/files/${id}`, { token: await tokenFor(p) })).status;

/** Rewrites an upload into what the previous Worker version left: no metadata flag, a 48 h expiry. */
async function makeLegacy(p: Principal, info: TransferInfo) {
  const key = `${p.userId}/${info.id}`;
  const object = await env.RELAY_BUCKET.get(key);
  await env.RELAY_BUCKET.put(key, await object!.arrayBuffer(), { customMetadata: { user_id: p.userId, transfer_id: info.id } });
  await runInDurableObject(trackerFor(env, p.userId, info.id), async (_tracker, state) => {
    const row = state.storage.sql.exec<{ json: string }>('SELECT json FROM transfer WHERE id = 1').one();
    const saved = { ...JSON.parse(row.json), expiresAt: Date.parse(info.created_at) + 48 * HOUR };
    state.storage.sql.exec('UPDATE transfer SET json = ? WHERE id = 1', JSON.stringify(saved));
    await state.storage.setAlarm(Date.now() + 48 * HOUR);
  });
}

describe('retained files', () => {
  it('keeps a retained file after 49 hours and deletes one that is not retained', async () => {
    const p = principal();
    const kept = await upload(p, true);
    const temp = await upload(p, false);
    await runCleanup(env, Date.now() + 49 * HOUR);
    expect(await status(p, kept.id)).toBe(200);
    expect(await status(p, temp.id)).toBe(410);
  });

  it('mirrors a far-future expiry for a retained file', async () => {
    const p = principal();
    const kept = await upload(p, true);
    const temp = await upload(p, false);
    expect(kept.expires_at).toBe(RETAINED_EXPIRES_AT);
    expect(RETAINED_EXPIRES_AT).toBe('9999-12-31T00:00:00.000Z');
    expect(supabase.fileTransfers.get(kept.id)?.expires_at).toBe(RETAINED_EXPIRES_AT);
    expect(Date.parse(temp.expires_at) - Date.parse(temp.created_at)).toBe(48 * HOUR);
  });

  it('schedules no expiry alarm for a retained file', async () => {
    const p = principal();
    const kept = await upload(p, true);
    const alarm = await waitFor(async () => {
      const at = await runInDurableObject(trackerFor(env, p.userId, kept.id), (_t, state) => state.storage.getAlarm());
      return at === null ? 'none' : undefined;
    });
    expect(alarm).toBe('none');
  });

  it('a deleted retained file stops looking available in the mirror', async () => {
    const p = principal();
    const kept = await upload(p, true);
    expect((await call(`/files/${kept.id}`, { method: 'DELETE', token: await tokenFor(p) })).status).toBe(204);
    await waitFor(() => Date.parse(supabase.fileTransfers.get(kept.id)!.expires_at) <= Date.now());
  });

  it('deletes an unreferenced retained file only after 24 hours', async () => {
    const p = principal();
    const orphan = await upload(p, true, { referenced: false });
    const memo = await upload(p, true, { referenced: false });
    supabase.memoAttachments.add(memo.id);

    await runCleanup(env, Date.now() + 23 * HOUR);
    expect(await status(p, orphan.id)).toBe(200);

    await runCleanup(env, Date.now() + 25 * HOUR);
    expect(await status(p, orphan.id)).toBe(410);
    expect(await env.RELAY_BUCKET.head(`${p.userId}/${orphan.id}`)).toBeNull();
    expect(await status(p, memo.id)).toBe(200);
  });

  it('deletes no retained file when the reference lookup fails', async () => {
    const p = principal();
    const kept = await upload(p, true, { referenced: false });
    const legacy = await upload(p, true, { referenced: false });
    await makeLegacy(p, legacy);
    supabase.failures.push({ match: 'rpc/unreferenced_transfers', status: 503, remaining: 99 });
    await runCleanup(env, Date.now() + 1000 * HOUR);
    expect(await status(p, kept.id)).toBe(200);
    expect(await status(p, legacy.id)).toBe(200);
  });

  it('deletes no retained file when the lookup answers with something unexpected', async () => {
    const p = principal();
    const kept = await upload(p, true, { referenced: false });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ message: 'nope' }));
    await runCleanup(env, Date.now() + 1000 * HOUR);
    expect(await env.RELAY_BUCKET.head(`${p.userId}/${kept.id}`)).not.toBeNull();
  });

  it('keeps every retained file when no database is configured', async () => {
    const p = principal();
    const kept = await upload(p, true, { referenced: false });
    const local: Env = { ...env, SUPABASE_URL: '' };
    await runCleanup(local, Date.now() + 1000 * HOUR);
    expect(await status(p, kept.id)).toBe(200);
  });

  it('keeps an old object without the metadata flag when its tracker says it is retained', async () => {
    const p = principal();
    const kept = await upload(p, true);
    await makeLegacy(p, kept);
    await runCleanup(env, Date.now() + 49 * HOUR);
    expect(await status(p, kept.id)).toBe(200);
    await waitFor(() => supabase.fileTransfers.get(kept.id)?.expires_at === RETAINED_EXPIRES_AT);
  });

  it('keeps an old object when its tracker cannot be asked', async () => {
    const p = principal();
    const kept = await upload(p, true);
    await makeLegacy(p, kept);
    const broken: Env = {
      ...env,
      TRANSFER_TRACKER: {
        idFromName: (name: string) => env.TRANSFER_TRACKER.idFromName(name),
        get: () => ({ expire: async () => { throw new Error('unreachable'); } }),
      } as unknown as Env['TRANSFER_TRACKER'],
    };
    await runCleanup(broken, Date.now() + 49 * HOUR);
    expect(await env.RELAY_BUCKET.head(`${p.userId}/${kept.id}`)).not.toBeNull();
  });

  it('keeps the file when an old 48 h alarm fires, and moves the mirrored expiry far away', async () => {
    const p = principal();
    const kept = await upload(p, true);
    await makeLegacy(p, kept);
    supabase.fileTransfers.delete(kept.id);
    // a day after the old expiry
    const later = Date.now() + 72 * HOUR;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await runDurableObjectAlarm(trackerFor(env, p.userId, kept.id));
    const row = await waitFor(() => supabase.fileTransfers.get(kept.id));
    expect(row.expires_at).toBe(RETAINED_EXPIRES_AT);
    expect(await env.RELAY_BUCKET.head(`${p.userId}/${kept.id}`)).not.toBeNull();
  });

  /** A bucket listing two objects a page, optionally failing from the nth call on. */
  function paged(failFrom = Infinity): Env {
    let calls = 0;
    return {
      ...env,
      RELAY_BUCKET: new Proxy(env.RELAY_BUCKET, {
        get(bucket, prop) {
          if (prop === 'list') {
            return async (o: R2ListOptions) => {
              if (++calls >= failFrom) throw new Error('listing failed');
              return bucket.list({ ...o, limit: 2 });
            };
          }
          const value = Reflect.get(bucket, prop) as unknown;
          return typeof value === 'function' ? value.bind(bucket) : value;
        },
      }),
    };
  }

  async function seed(count: number) {
    const all = await env.RELAY_BUCKET.list();
    if (all.objects.length > 0) await env.RELAY_BUCKET.delete(all.objects.map((o) => o.key));
    const userId = uuid();
    const keys = Array.from({ length: count }, () => `${userId}/${uuid()}`).sort();
    for (const k of keys) await env.RELAY_BUCKET.put(k, 'x', { customMetadata: { retain: '1' } });
    return { userId, keys };
  }

  it('gets through every page of a long listing', async () => {
    const { userId, keys } = await seed(5);
    const used = [keys[0]!, keys[3]!];
    for (const k of used) supabase.storageFiles.push({ userId, transferId: k.split('/')[1]! });
    const res = await runCleanup(paged(), Date.now() + 25 * HOUR);
    expect(supabase.ownerChecks.flat().sort()).toEqual(keys.map((k) => k.split('/')[1]));
    expect((await env.RELAY_BUCKET.list({ prefix: userId })).objects.map((o) => o.key)).toEqual(used);
    expect(res).toEqual({ scanned: 5, expired: 3 });
  });

  it('deletes nothing still referred to, or not yet checked, when a later page cannot be listed', async () => {
    const { userId, keys } = await seed(6);
    for (const k of keys) supabase.storageFiles.push({ userId, transferId: k.split('/')[1]! });
    await expect(runCleanup(paged(2), Date.now() + 1000 * HOUR)).rejects.toThrow('listing failed');
    expect((await env.RELAY_BUCKET.list({ prefix: userId })).objects).toHaveLength(6);
  });

  it('does not delete a file sent again while the sweep is running', async () => {
    const p = principal();
    const temp = await upload(p, false);
    const key = `${p.userId}/${temp.id}`;
    const racing: Env = {
      ...env,
      TRANSFER_TRACKER: {
        idFromName: (name: string) => env.TRANSFER_TRACKER.idFromName(name),
        get: (id: DurableObjectId) => ({
          expire: async (now: number) => {
            const outcome = await env.TRANSFER_TRACKER.get(id).expire(now);
            await sleep(5);
            await env.RELAY_BUCKET.put(key, 'sent again', { customMetadata: { retain: '1' } });
            return outcome;
          },
        }),
      } as unknown as Env['TRANSFER_TRACKER'],
    };
    await runCleanup(racing, Date.now() + 49 * HOUR);
    expect(await env.RELAY_BUCKET.head(key)).not.toBeNull();
  });

  it('asks about owners 500 files at a time', async () => {
    const all = await env.RELAY_BUCKET.list();
    if (all.objects.length > 0) await env.RELAY_BUCKET.delete(all.objects.map((o) => o.key));
    const userId = uuid();
    const keys = Array.from({ length: 501 }, () => `${userId}/${uuid()}`);
    for (let i = 0; i < keys.length; i += 50) {
      await Promise.all(keys.slice(i, i + 50).map((k) => env.RELAY_BUCKET.put(k, 'x', { customMetadata: { retain: '1' } })));
    }
    // how many owner checks had been made at each listing: candidates must not pile up for the whole bucket
    const checksAtList: number[] = [];
    const watched: Env = {
      ...env,
      RELAY_BUCKET: new Proxy(env.RELAY_BUCKET, {
        get(bucket, prop) {
          if (prop === 'list') {
            return async (o: R2ListOptions) => {
              if (o.include) checksAtList.push(supabase.ownerChecks.length);
              return bucket.list(o);
            };
          }
          const value = Reflect.get(bucket, prop) as unknown;
          return typeof value === 'function' ? value.bind(bucket) : value;
        },
      }),
    };
    const res = await runCleanup(watched, Date.now() + 25 * HOUR);
    expect(checksAtList.at(-1)).toBe(1);
    expect(supabase.ownerChecks.map((ids) => ids.length)).toEqual([500, 1]);
    expect(res.expired).toBe(501);
  }, 60_000);
});

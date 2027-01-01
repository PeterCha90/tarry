import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env.js';
import { uploadFile } from '../src/files.js';
import { HttpError } from '../src/http.js';
import type { RelayClaims } from '../src/protocol.js';
import { usageResponse, usedBytes } from '../src/usage.js';
import { BASE, bytes, call, FakeSupabase, principal, tokenFor, uuid, type Principal } from './helpers.js';

let supabase: FakeSupabase;
beforeEach(() => {
  supabase = new FakeSupabase();
  supabase.install();
});
afterEach(() => vi.restoreAllMocks());

const small: Env = { ...env, QUOTA_BYTES: '1000' };

function account() {
  const p = principal();
  supabase.devices.set(p.userId, [p.deviceId, uuid()]);
  return p;
}
const claims = (p: Principal): RelayClaims => ({ user_id: p.userId, device_id: p.deviceId, exp: 0 });
const request = (size: number, declared = size) =>
  new Request(`${BASE}/files`, {
    method: 'POST',
    headers: { 'content-length': String(declared), 'x-tarry-retain': '1' },
    body: bytes(size),
  });

/** Status and error code, whether the handler answered or threw. */
async function send(p: Principal, size: number, opts: { env?: Env; declared?: number } = {}) {
  try {
    const res = await uploadFile(request(size, opts.declared), opts.env ?? small, claims(p));
    return { status: res.status, code: null };
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    return { status: err.status, code: err.code };
  }
}
const stored = async (p: Principal) => (await env.RELAY_BUCKET.list({ prefix: `${p.userId}/` })).objects.map((o) => o.size);

describe('quota', () => {
  it('refuses the upload that does not fit and stores nothing of it', async () => {
    const p = account();
    expect((await send(p, 600)).status).toBe(201);
    expect(await send(p, 500)).toEqual({ status: 507, code: 'quota_exceeded' });
    expect(await stored(p)).toEqual([600]);
  });

  it('allows exactly the quota and refuses one byte more', async () => {
    const p = account();
    expect((await send(p, 600)).status).toBe(201);
    expect(await send(p, 401)).toEqual({ status: 507, code: 'quota_exceeded' });
    expect((await send(p, 400)).status).toBe(201);
    expect(await usedBytes(env, p.userId)).toBe(1000);
    expect(await send(p, 1)).toEqual({ status: 507, code: 'quota_exceeded' });
  });

  it('recounts the stored object, so an upload that slipped past the first check is removed', async () => {
    const p = account();
    expect((await send(p, 600)).status).toBe(201);
    let lists = 0;
    const racing: Env = {
      ...small,
      RELAY_BUCKET: new Proxy(env.RELAY_BUCKET, {
        get(bucket, prop) {
          // the first count sees the account as it was before another upload landed
          if (prop === 'list') return async (o: R2ListOptions) => (++lists === 1 ? { objects: [], truncated: false } : bucket.list(o));
          const value = Reflect.get(bucket, prop) as unknown;
          return typeof value === 'function' ? value.bind(bucket) : value;
        },
      }),
    };
    expect(await send(p, 401, { env: racing })).toEqual({ status: 507, code: 'quota_exceeded' });
    expect(await stored(p)).toEqual([600]);
  });

  it('never stores more than the quota when uploads run at once', async () => {
    const p = account();
    await Promise.all([send(p, 600), send(p, 600), send(p, 600)]);
    expect(await usedBytes(env, p.userId)).toBeLessThanOrEqual(1000);
  });

  it('a Content-Length smaller than the body cannot get a larger object in', async () => {
    const p = account();
    expect((await send(p, 600)).status).toBe(201);
    expect((await send(p, 500, { declared: 100 })).status).toBeGreaterThanOrEqual(400);
    expect(await stored(p)).toEqual([600]);
  });

  it('counts the stored sizes, whatever the 보관소 rows claim', async () => {
    const p = account();
    expect((await send(p, 600)).status).toBe(201);
    // storage_files carries no usable size here at all: the relay never asks for it
    expect((await send(p, 500)).status).toBe(507);
    expect(supabase.requests.some((r) => r.url.includes('storage_files'))).toBe(false);
  });

  it('reports usage per account', async () => {
    const p = account();
    await send(p, 600);
    expect(await (await usageResponse(small, claims(p))).json()).toEqual({ used_bytes: 600, quota_bytes: 1000 });
    expect(await (await usageResponse(small, claims(account()))).json()).toEqual({ used_bytes: 0, quota_bytes: 1000 });
  });

  it('serves GET /usage with the deployed quota', async () => {
    const p = account();
    await send(p, 600);
    const res = await call('/usage', { token: await tokenFor(p) });
    expect(await res.json()).toEqual({ used_bytes: 600, quota_bytes: 1_073_741_824 });
    expect((await call('/usage')).status).toBe(401);
  });

  it('deleting a file frees its space', async () => {
    const p = account();
    const res = await uploadFile(request(600), small, claims(p));
    const { id } = (await res.json()) as { id: string };
    expect((await call(`/files/${id}`, { method: 'DELETE', token: await tokenFor(p) })).status).toBe(204);
    expect(await usedBytes(env, p.userId)).toBe(0);
    expect((await send(p, 1000)).status).toBe(201);
  });
});

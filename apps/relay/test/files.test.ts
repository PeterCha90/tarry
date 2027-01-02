import { env } from 'cloudflare:workers';
import { runDurableObjectAlarm } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { runCleanup } from '../src/cleanup.js';
import { trackerFor } from '../src/files.js';
import type { AckResult, TransferInfo } from '../src/protocol.js';
import { BASE, bytes, call, FakeSupabase, principal, sleep, tokenFor, uuid, waitFor } from './helpers.js';

let supabase: FakeSupabase;
beforeEach(() => {
  supabase = new FakeSupabase();
  supabase.install();
});
afterEach(() => vi.restoreAllMocks());

async function upload(p: ReturnType<typeof principal>, data: Uint8Array, name = 'photo one.png') {
  return call('/files', {
    token: await tokenFor(p),
    body: data,
    headers: { 'x-tarry-file-name': encodeURIComponent(name), 'x-tarry-mime-type': 'image/png' },
  });
}

async function listKeys(prefix: string): Promise<string[]> {
  return (await env.RELAY_BUCKET.list({ prefix })).objects.map((o) => o.key);
}

describe('upload / download / ack', () => {
  it('stores the blob, mirrors to Supabase, and deletes it once every device acked', async () => {
    const uploader = principal();
    const phone = principal(uploader.userId);
    const tablet = principal(uploader.userId);
    supabase.devices.set(uploader.userId, [uploader.deviceId, phone.deviceId, tablet.deviceId]);

    const data = bytes(5000);
    const res = await upload(uploader, data);
    expect(res.status).toBe(201);
    const info = (await res.json()) as TransferInfo;
    expect(info.status).toBe('active');
    expect(info.size).toBe(5000);
    expect(info.file_name).toBe('photo one.png');
    expect(info.target_device_ids.sort()).toEqual([uploader.deviceId, phone.deviceId, tablet.deviceId].sort());
    expect(info.acked_device_ids).toEqual([uploader.deviceId]);
    expect(info.pending_device_ids.sort()).toEqual([phone.deviceId, tablet.deviceId].sort());
    expect(Date.parse(info.expires_at) - Date.parse(info.created_at)).toBe(48 * 3600 * 1000);
    expect(await listKeys(`${uploader.userId}/`)).toEqual([`${uploader.userId}/${info.id}`]);

    // Mirrored to Supabase with the service role key (via the Durable Object alarm).
    const mirrored = await waitFor(() => supabase.fileTransfers.get(info.id));
    expect(mirrored).toMatchObject({ user_id: uploader.userId, size: 5000, uploader_device_id: uploader.deviceId, file_name: 'photo one.png' });
    expect(supabase.requests.every((r) => r.authorization === `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`)).toBe(true);

    // Recipient downloads the exact bytes.
    const dl = await call(`/files/${info.id}`, { token: await tokenFor(phone) });
    expect(dl.status).toBe(200);
    expect(decodeURIComponent(dl.headers.get('x-tarry-file-name') ?? '')).toBe('photo one.png');
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(data);

    // First ack: still pending for the tablet.
    const ack1 = await call(`/files/${info.id}/ack`, { method: 'POST', token: await tokenFor(phone) });
    expect(ack1.status).toBe(200);
    const r1 = (await ack1.json()) as AckResult;
    expect(r1.status).toBe('active');
    expect(r1.pending_device_ids).toEqual([tablet.deviceId]);
    expect(await listKeys(`${uploader.userId}/`)).toHaveLength(1);

    // Duplicate ack is idempotent.
    const dup = await call(`/files/${info.id}/ack`, { method: 'POST', token: await tokenFor(phone) });
    expect(((await dup.json()) as AckResult).pending_device_ids).toEqual([tablet.deviceId]);

    // Last ack deletes the object (FILE-3).
    const ack2 = await call(`/files/${info.id}/ack`, { method: 'POST', token: await tokenFor(tablet) });
    const r2 = (await ack2.json()) as AckResult;
    expect(r2.status).toBe('completed');
    expect(r2.pending_device_ids).toEqual([]);
    expect(await listKeys(`${uploader.userId}/`)).toEqual([]);

    const gone = await call(`/files/${info.id}`, { token: await tokenFor(tablet) });
    expect(gone.status).toBe(410);
    expect(((await gone.json()) as { error: string }).error).toBe('gone');

    // Final mirror shows all devices acked.
    await waitFor(() => supabase.fileTransfers.get(info.id)?.acked_device_ids.length === 3);
    // Late ack after completion stays a harmless 200.
    const late = await call(`/files/${info.id}/ack`, { method: 'POST', token: await tokenFor(phone) });
    expect(late.status).toBe(200);
  });

  it('deletes immediately when the uploader is the only device', async () => {
    const solo = principal();
    supabase.devices.set(solo.userId, [solo.deviceId]);
    const res = await upload(solo, bytes(10));
    const info = (await res.json()) as TransferInfo;
    expect(info.status).toBe('completed');
    expect(await listKeys(`${solo.userId}/`)).toEqual([]);
  });

  it('ignores revoked devices (they are not in the server-side device list)', async () => {
    const a = principal();
    const b = principal(a.userId);
    supabase.devices.set(a.userId, [a.deviceId, b.deviceId]); // revoked ones are filtered by the query
    const info = (await (await upload(a, bytes(10))).json()) as TransferInfo;
    expect(info.target_device_ids).not.toContain(uuid());
    // not requests[0]: a mirror alarm of an earlier test may land first
    expect(supabase.requests.find((r) => r.url.includes('/devices'))?.url).toContain('revoked_at=is.null');
  });

  it('a device of the same user linked after the upload can read the file; its ACK does not count', async () => {
    const a = principal();
    const b = principal(a.userId);
    supabase.devices.set(a.userId, [a.deviceId, b.deviceId]);
    const data = bytes(10);
    const info = (await (await upload(a, data)).json()) as TransferInfo;

    const late = principal(a.userId); // a second PC, linked after the upload
    const got = await call(`/files/${info.id}`, { token: await tokenFor(late) });
    expect(got.status).toBe(200);
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(data);
    const ack = await call(`/files/${info.id}/ack`, { method: 'POST', token: await tokenFor(late) });
    expect(ack.status).toBe(200);
    const after = (await ack.json()) as { acked_device_ids: string[]; pending_device_ids: string[] };
    expect(after.acked_device_ids).not.toContain(late.deviceId);
    expect(after.pending_device_ids).toEqual([b.deviceId]);
    // still waiting for the device it was sent to
    expect(await listKeys(`${a.userId}/`)).toHaveLength(1);
  });

  it('a device of another user cannot reach the file at all', async () => {
    const a = principal();
    supabase.devices.set(a.userId, [a.deviceId, principal(a.userId).deviceId]);
    const info = (await (await upload(a, bytes(10))).json()) as TransferInfo;
    const other = principal();
    expect((await call(`/files/${info.id}`, { token: await tokenFor(other) })).status).toBe(404);
    expect((await call(`/files/${info.id}/ack`, { method: 'POST', token: await tokenFor(other) })).status).toBe(404);
  });

  it('supports Range requests', async () => {
    const a = principal();
    const b = principal(a.userId);
    supabase.devices.set(a.userId, [a.deviceId, b.deviceId]);
    const data = bytes(1000);
    const info = (await (await upload(a, data)).json()) as TransferInfo;
    const res = await call(`/files/${info.id}`, { token: await tokenFor(b), headers: { range: 'bytes=100-199' } });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 100-199/1000');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(data.subarray(100, 200));
  });

  it('answers 503 and stores nothing when the device lookup fails', async () => {
    const a = principal();
    supabase.failures.push({ match: 'GET /rest/v1/devices', status: 500, remaining: 1 });
    const res = await upload(a, bytes(10));
    expect(res.status).toBe(503);
    expect(await listKeys(`${a.userId}/`)).toEqual([]);
  });
});

describe('Supabase mirror retries', () => {
  it('retries transient failures from the alarm and gives up on permanent ones without failing the request', async () => {
    const a = principal();
    const b = principal(a.userId);
    supabase.devices.set(a.userId, [a.deviceId, b.deviceId]);
    supabase.failures.push({ match: 'POST /rest/v1/file_transfers', status: 503, remaining: 2 });

    const res = await upload(a, bytes(10));
    expect(res.status).toBe(201);
    const info = (await res.json()) as TransferInfo;

    const stub = trackerFor(env, a.userId, info.id);
    for (let i = 0; i < 6 && !supabase.fileTransfers.has(info.id); i++) {
      await sleep(30);
      await runDurableObjectAlarm(stub);
    }
    expect(supabase.fileTransfers.get(info.id)?.id).toBe(info.id);
    expect(supabase.fileTransferWrites.length).toBeGreaterThanOrEqual(1);
  });

  it('does not retry permanent (4xx) errors forever', async () => {
    const a = principal();
    const b = principal(a.userId);
    supabase.devices.set(a.userId, [a.deviceId, b.deviceId]);
    supabase.failures.push({ match: 'POST /rest/v1/file_transfers', status: 409, remaining: 99 });
    const info = (await (await upload(a, bytes(10))).json()) as TransferInfo;
    const stub = trackerFor(env, a.userId, info.id);
    await sleep(100);
    await runDurableObjectAlarm(stub);
    const posts = () => supabase.requests.filter((r) => r.method === 'POST').length;
    const before = posts();
    await runDurableObjectAlarm(stub); // nothing dirty any more
    expect(posts()).toBe(before);
    // The transfer itself keeps working.
    expect((await call(`/files/${info.id}`, { token: await tokenFor(b) })).status).toBe(200);
  });
});

describe('size limits', () => {
  it('rejects by declared Content-Length before reading the body', async () => {
    const a = principal();
    supabase.devices.set(a.userId, [a.deviceId, uuid()]);
    const res = await call('/files', {
      token: await tokenFor(a),
      body: bytes(8),
      contentLength: 100 * 1024 * 1024 + 1,
    });
    expect(res.status).toBe(413);
    expect(await listKeys(`${a.userId}/`)).toEqual([]);
    // Rejected before the device lookup, so Supabase was never contacted.
    expect(supabase.requests).toHaveLength(0);
  });

  it('accepts exactly the limit and rejects limit + 1 (small override)', async () => {
    const a = principal();
    supabase.devices.set(a.userId, [a.deviceId, uuid()]);
    const small = { ...env, MAX_FILE_BYTES: '64' };
    const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
    const send = async (n: number) =>
      worker.fetch(
        new Request(`${BASE}/files`, {
          method: 'POST',
          headers: { authorization: `Bearer ${await tokenFor(a)}`, 'content-length': String(n) },
          body: bytes(n),
        }) as never,
        small,
        ctx,
      );
    expect((await send(64)).status).toBe(201);
    expect((await send(65)).status).toBe(413);
    expect(await listKeys(`${a.userId}/`)).toHaveLength(1);
  });

  it('enforces the limit on counted bytes when Content-Length lies', async () => {
    const a = principal();
    supabase.devices.set(a.userId, [a.deviceId, uuid()]);
    const small = { ...env, MAX_FILE_BYTES: '64' };
    const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes(40));
        c.enqueue(bytes(40));
        c.close();
      },
    });
    const res = await worker.fetch(
      new Request(`${BASE}/files`, {
        method: 'POST',
        headers: { authorization: `Bearer ${await tokenFor(a)}`, 'content-length': '50' },
        body: stream,
        duplex: 'half',
      } as RequestInit) as never,
      small,
      ctx,
    );
    expect(res.status).toBe(413);
    expect(await listKeys(`${a.userId}/`)).toEqual([]);
  });

  it('requires Content-Length, refuses empty bodies and multipart', async () => {
    const a = principal();
    supabase.devices.set(a.userId, [a.deviceId, uuid()]);
    const token = await tokenFor(a);
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes(10));
        c.close();
      },
    });
    expect((await call('/files', { token, body: stream, method: 'POST' })).status).toBe(411);
    expect((await call('/files', { token, body: bytes(0), method: 'POST', contentLength: 0 })).status).toBe(400);
    const multipart = await call('/files', { token, body: bytes(10), headers: { 'content-type': 'multipart/form-data; boundary=x' } });
    expect(multipart.status).toBe(415);
    expect(await listKeys(`${a.userId}/`)).toEqual([]);
  });
});

describe('retained transfers (보관소 notes)', () => {
  const retainHeaders = (name: string) => ({ 'x-tarry-file-name': encodeURIComponent(name), 'x-tarry-retain': '1' });

  it('a self-chat file stays downloadable by the uploader when it is the only device', async () => {
    const me = principal();
    supabase.devices.set(me.userId, [me.deviceId]);
    const data = bytes(1200);
    const res = await call('/files', { token: await tokenFor(me), body: data, headers: retainHeaders('note.pdf') });
    expect(res.status).toBe(201);
    const info = (await res.json()) as TransferInfo;
    expect(info.status).toBe('active');
    expect(await listKeys(`${me.userId}/`)).toEqual([`${me.userId}/${info.id}`]);

    for (let i = 0; i < 2; i++) {
      const dl = await call(`/files/${info.id}`, { token: await tokenFor(me) });
      expect(dl.status).toBe(200);
      expect(new Uint8Array(await dl.arrayBuffer())).toEqual(data);
    }
  });

  it('is not deleted when every device acked, and still expires after 48 h', async () => {
    const me = principal();
    const phone = principal(me.userId);
    supabase.devices.set(me.userId, [me.deviceId, phone.deviceId]);
    const info = (await (await call('/files', { token: await tokenFor(me), body: bytes(300), headers: retainHeaders('a.md') })).json()) as TransferInfo;

    const ack = await call(`/files/${info.id}/ack`, { method: 'POST', token: await tokenFor(phone) });
    expect(((await ack.json()) as AckResult).status).toBe('active');
    expect(await listKeys(`${me.userId}/`)).toHaveLength(1);
    expect((await call(`/files/${info.id}`, { token: await tokenFor(me) })).status).toBe(200);

    // the TTL cleanup still removes it
    const { runCleanup } = await import('../src/cleanup.js');
    await runCleanup(env, Date.now() + 49 * 3600 * 1000);
    expect(await listKeys(`${me.userId}/`)).toEqual([]);
    expect((await call(`/files/${info.id}`, { token: await tokenFor(me) })).status).toBe(410);
  });

  it('lets webview clients send the retain header (CORS preflight)', async () => {
    const res = await call('/files', { method: 'OPTIONS' });
    const allowed = (res.headers.get('access-control-allow-headers') ?? '').split(',').map((h) => h.trim());
    expect(allowed).toEqual(expect.arrayContaining(['x-tarry-retain', 'x-tarry-file-name', 'x-tarry-mime-type', 'authorization']));
    expect(res.headers.get('access-control-allow-methods')).toContain('DELETE');
  });

  it('the owner can delete a retained file before its TTL, from any of their devices', async () => {
    const me = principal();
    const phone = principal(me.userId);
    supabase.devices.set(me.userId, [me.deviceId]);
    const info = (await (await call('/files', { token: await tokenFor(me), body: bytes(400), headers: retainHeaders('id.jpg') })).json()) as TransferInfo;
    expect(await listKeys(`${me.userId}/`)).toHaveLength(1);

    // the phone was paired after the upload, so it is not a target; it may still delete its owner's file
    const del = await call(`/files/${info.id}`, { method: 'DELETE', token: await tokenFor(phone) });
    expect(del.status).toBe(204);
    expect(await listKeys(`${me.userId}/`)).toEqual([]);
    expect((await call(`/files/${info.id}`, { token: await tokenFor(me) })).status).toBe(410);
    // deleting again is harmless
    expect((await call(`/files/${info.id}`, { method: 'DELETE', token: await tokenFor(me) })).status).toBe(204);
  });

  it('another user cannot delete the file, and unknown ids are 404', async () => {
    const me = principal();
    const stranger = principal();
    supabase.devices.set(me.userId, [me.deviceId]);
    const info = (await (await call('/files', { token: await tokenFor(me), body: bytes(50), headers: retainHeaders('x.md') })).json()) as TransferInfo;
    expect((await call(`/files/${info.id}`, { method: 'DELETE', token: await tokenFor(stranger) })).status).toBe(404);
    expect(await listKeys(`${me.userId}/`)).toHaveLength(1);
    expect((await call(`/files/${uuid()}`, { method: 'DELETE', token: await tokenFor(me) })).status).toBe(404);
  });

  it('without the retain header the old behaviour is unchanged (deleted at upload for a single device)', async () => {
    const me = principal();
    supabase.devices.set(me.userId, [me.deviceId]);
    const info = (await (await upload(me, bytes(100))).json()) as TransferInfo;
    expect(info.status).toBe('completed');
    expect(await listKeys(`${me.userId}/`)).toEqual([]);
  });
});

describe('48 hours for every file', () => {
  it('has no quota, usage, exists or same-id re-upload routes', async () => {
    const p = principal();
    const token = await tokenFor(p);
    expect((await call('/usage', { token })).status).toBe(404);
    expect((await call('/files/exists', { method: 'POST', token })).status).toBe(404);
    expect((await call(`/files/${uuid()}`, { method: 'POST', token, body: bytes(10) })).status).toBe(404);
    // the old route also said 404 for an unknown id, but asked for a token first
    expect((await call(`/files/${uuid()}`, { method: 'POST', body: bytes(10) })).status).toBe(404);
  });

  it('expires a retained upload after 48 hours', async () => {
    const p = principal();
    supabase.devices.set(p.userId, [p.deviceId]);
    const res = await call('/files', { token: await tokenFor(p), body: bytes(100), headers: { 'x-tarry-file-name': 'a', 'x-tarry-retain': '1' } });
    const info = (await res.json()) as TransferInfo;
    expect(Date.parse(info.expires_at) - Date.parse(info.created_at)).toBe(48 * 3600 * 1000);
    expect(await listKeys(`${p.userId}/`)).toHaveLength(1);
    await runCleanup(env, Date.now() + 48 * 3600 * 1000 + 60_000);
    expect(await listKeys(`${p.userId}/`)).toEqual([]);
  });
});

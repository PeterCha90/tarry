import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackupInfo, DeleteUserDataResult, TransferInfo } from '../src/protocol.js';
import { base64UrlEncode, signRelayToken } from '../src/token.js';
import { bytes, call, FakeSupabase, principal, tokenFor, uuid } from './helpers.js';

let supabase: FakeSupabase;
beforeEach(() => {
  supabase = new FakeSupabase();
  supabase.install();
});
afterEach(() => vi.restoreAllMocks());

const ROUTES: Array<[string, string]> = [
  ['POST', '/files'],
  ['GET', `/files/${uuid()}`],
  ['POST', `/files/${uuid()}/ack`],
  ['POST', '/backups'],
  ['GET', '/backups'],
  ['GET', `/backups/${uuid()}`],
  ['DELETE', `/backups/${uuid()}`],
];

describe('authentication', () => {
  it('rejects missing, malformed and forged tokens on every route', async () => {
    const p = principal();
    const claims = { user_id: p.userId, device_id: p.deviceId, exp: Math.floor(Date.now() / 1000) + 600 };
    const wrongSecret = await signRelayToken(claims, 'some-other-secret-some-other-secret!');
    const expired = await signRelayToken({ ...claims, exp: Math.floor(Date.now() / 1000) - 5 }, env.RELAY_HMAC_SECRET);
    const good = await tokenFor(p);
    const [payload, sig] = good.split('.') as [string, string];
    const tamperedPayload = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ ...claims, user_id: uuid() })));
    const badClaims = await signRelayToken({ user_id: 'not-a-uuid', device_id: p.deviceId, exp: claims.exp }, env.RELAY_HMAC_SECRET);

    const bad: Array<string | null> = [null, '', 'garbage', 'a.b', wrongSecret, expired, `${tamperedPayload}.${sig}`, `${payload}.`, badClaims, `${payload}.${sig}x`];
    for (const [method, path] of ROUTES) {
      for (const token of bad) {
        const res = await call(path, { method, token, body: method === 'POST' && path !== `/files/${uuid()}/ack` ? bytes(4) : null });
        expect(res.status, `${method} ${path} token=${token?.slice(0, 12)}`).toBe(401);
      }
    }
    // Header scheme must be Bearer.
    const basic = await call('/backups', { headers: { authorization: `Basic ${good}` } });
    expect(basic.status).toBe(401);
    expect(basic.headers.get('www-authenticate')).toBe('Bearer');
  });

  it('accepts a valid token', async () => {
    const res = await call('/backups', { token: await tokenFor(principal()) });
    expect(res.status).toBe(200);
  });

  it('exposes /health without auth, answers CORS preflight and unknown routes', async () => {
    expect((await call('/health')).status).toBe(200);
    const pre = await call('/files', { method: 'OPTIONS' });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-headers')).toContain('authorization');
    const unknown = await call('/nope', { token: await tokenFor(principal()) });
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get('access-control-allow-origin')).toBe('*');
  });
});

describe('per-user isolation', () => {
  it('denies access to another user transfers and backups', async () => {
    const alice = principal();
    const aliceTablet = principal(alice.userId);
    const bob = principal();
    supabase.devices.set(alice.userId, [alice.deviceId, aliceTablet.deviceId]);
    supabase.devices.set(bob.userId, [bob.deviceId]);

    const up = await call('/files', { token: await tokenFor(alice), body: bytes(50) });
    const transfer = (await up.json()) as TransferInfo;
    const bk = (await (await call('/backups', { token: await tokenFor(alice), body: bytes(50) })).json()) as BackupInfo;

    const bobToken = await tokenFor(bob);
    // Bob cannot read, ack or even probe Alice's transfer: indistinguishable from "does not exist".
    expect((await call(`/files/${transfer.id}`, { token: bobToken })).status).toBe(404);
    expect((await call(`/files/${transfer.id}/ack`, { method: 'POST', token: bobToken })).status).toBe(404);
    // Even reusing one of Alice's device ids in Bob's own token does not help (token user decides the namespace).
    const spoof = await tokenFor({ userId: bob.userId, deviceId: aliceTablet.deviceId });
    expect((await call(`/files/${transfer.id}`, { token: spoof })).status).toBe(404);

    expect((await call(`/backups/${bk.id}`, { token: bobToken })).status).toBe(404);
    expect((await call(`/backups/${bk.id}`, { method: 'DELETE', token: bobToken })).status).toBe(404);
    const bobList = (await (await call('/backups', { token: bobToken })).json()) as { backups: BackupInfo[] };
    expect(bobList.backups).toEqual([]);

    // Alice is unaffected.
    expect((await call(`/files/${transfer.id}`, { token: await tokenFor(aliceTablet) })).status).toBe(200);
    expect((await call(`/backups/${bk.id}`, { token: await tokenFor(alice) })).status).toBe(200);
  });
});

describe('DELETE /users/:id/data (account deletion)', () => {
  it('requires the service key', async () => {
    const victim = principal();
    const path = `/users/${victim.userId}/data`;
    expect((await call(path, { method: 'DELETE' })).status).toBe(401);
    expect((await call(path, { method: 'DELETE', token: 'wrong' })).status).toBe(401);
    // A valid user relay token is not service auth, not even for the same user.
    expect((await call(path, { method: 'DELETE', token: await tokenFor(victim) })).status).toBe(401);
    expect((await call(`/users/not-a-uuid/data`, { method: 'DELETE', token: env.SUPABASE_SERVICE_ROLE_KEY })).status).toBe(400);
    expect((await call(`/users/${victim.userId}/data`, { method: 'POST', token: env.SUPABASE_SERVICE_ROLE_KEY })).status).toBe(404);
  });

  it('removes every transfer and backup of that user only', async () => {
    const a = principal();
    const a2 = principal(a.userId);
    const b = principal();
    supabase.devices.set(a.userId, [a.deviceId, a2.deviceId]);
    supabase.devices.set(b.userId, [b.deviceId, uuid()]);

    const t1 = (await (await call('/files', { token: await tokenFor(a), body: bytes(10), headers: { 'x-tarry-file-name': 'secret.txt' } })).json()) as TransferInfo;
    await call('/files', { token: await tokenFor(a), body: bytes(10) });
    for (let i = 0; i < 3; i++) await call('/backups', { token: await tokenFor(a), body: bytes(10) });
    const tb = (await (await call('/files', { token: await tokenFor(b), body: bytes(10) })).json()) as TransferInfo;
    const bb = (await (await call('/backups', { token: await tokenFor(b), body: bytes(10) })).json()) as BackupInfo;

    const res = await call(`/users/${a.userId}/data`, { method: 'DELETE', token: env.SUPABASE_SERVICE_ROLE_KEY });
    expect(res.status).toBe(200);
    expect((await res.json()) as DeleteUserDataResult).toEqual({ transfers_deleted: 2, backups_deleted: 3 });

    expect((await env.RELAY_BUCKET.list({ prefix: `${a.userId}/` })).objects).toHaveLength(0);
    expect((await env.BACKUP_BUCKET.list({ prefix: `${a.userId}/` })).objects).toHaveLength(0);
    // Tracker state was purged too: the transfer no longer exists for anyone.
    expect((await call(`/files/${t1.id}`, { token: await tokenFor(a2) })).status).toBe(404);

    // Bob is untouched.
    expect((await call(`/files/${tb.id}`, { token: await tokenFor(b) })).status).toBe(200);
    expect((await call(`/backups/${bb.id}`, { token: await tokenFor(b) })).status).toBe(200);

    // Idempotent.
    const again = await call(`/users/${a.userId}/data`, { method: 'DELETE', token: env.SUPABASE_SERVICE_ROLE_KEY });
    expect((await again.json()) as DeleteUserDataResult).toEqual({ transfers_deleted: 0, backups_deleted: 0 });
  });
});

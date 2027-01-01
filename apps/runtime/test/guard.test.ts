import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DeviceGuard, RevokedMarker, type RevokedReason } from '../src/device/guard.js';
import { nullLogger } from '../src/log.js';
import { Runtime } from '../src/runtime.js';
import { EXIT, MemoryStatusEmitter } from '../src/status.js';
import { testConfig } from './helpers/config.js';
import { FakeSupabase } from './helpers/fake-supabase.js';
import { DEVICE, USER } from './helpers/tool-context.js';

// Boot tests need a signed-in client without a server; other tests here never reach the connection.
const boot = vi.hoisted(() => ({ sb: null as unknown }));
vi.mock('../src/supabase.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/supabase.js')>()),
  connectSupabase: async () => ({
    sb: boot.sb,
    session: { userId: '11111111-1111-4111-8111-111111111111', accessToken: 'a', refreshToken: 'r', expiresAt: null },
  }),
}));

function setup(row: Record<string, unknown> | null = {}) {
  const db = new FakeSupabase();
  if (row) db.seed('devices', [{ id: DEVICE, user_id: USER, is_core: true, revoked_at: null, public_key: 'pk', memory_enabled: true, type: 'pc', ...row }]);
  const dir = mkdtempSync(join(tmpdir(), 'tarry-guard-'));
  const status = new MemoryStatusEmitter();
  const revoked: RevokedReason[] = [];
  const sessionLost = { n: 0 };
  const guard = new DeviceGuard({
    sb: db.asSb(),
    userId: USER,
    deviceId: DEVICE,
    marker: new RevokedMarker(dir),
    status,
    log: nullLogger,
    onRevoked: (r) => void revoked.push(r),
    onSessionLost: () => void (sessionLost.n += 1),
  });
  return { db, dir, status, revoked, guard, sessionLost };
}

describe('DeviceGuard (PRD 4.2 force release)', () => {
  it('accepts an active core device and heartbeats', async () => {
    const { guard, db, revoked } = setup();
    expect(await guard.check()).toMatchObject({ ok: true });
    await guard.tick();
    expect(db.rpcCalls).toEqual([{ fn: 'heartbeat', args: { p_device_id: DEVICE } }]);
    expect(revoked).toEqual([]);
  });

  it.each<[string, Record<string, unknown> | null, RevokedReason]>([
    ['revoked_at set', { revoked_at: '2026-12-05T00:00:00Z', is_core: false }, 'revoked_at'],
    ['device row deleted', null, 'device_missing'],
    ['row belongs to another user', { user_id: '99999999-9999-4999-8999-999999999999' }, 'device_missing'],
  ])('revokes when %s: stops, signs out locally, tells the host, persists the marker', async (_n, row, reason) => {
    const { guard, db, status, revoked, dir } = setup(row);
    await guard.tick();
    expect(revoked).toEqual([reason]);
    expect(db.signedOut).toBe(true);
    expect(status.lines).toContainEqual({ type: 'revoked', reason, deviceId: DEVICE });
    expect(db.rpcCalls).toEqual([]); // never heartbeats a revoked device
    expect(await new RevokedMarker(dir).has(DEVICE)).toBe(true);
    expect(guard.isRevoked).toBe(true);
    // idempotent
    await guard.tick();
    expect(revoked).toHaveLength(1);
  });

  it('a demoted device stops but can serve again later', async () => {
    const { guard, db, status, revoked, dir } = setup({ is_core: false });
    await guard.tick();
    expect(revoked).toEqual(['not_core']);
    expect(status.lines).toContainEqual({ type: 'revoked', reason: 'not_core', deviceId: DEVICE });
    expect(await new RevokedMarker(dir).has(DEVICE)).toBe(false);
    expect(db.signedOut).toBe(false);
    expect(db.rpcCalls).toEqual([]); // never heartbeats while demoted
    expect(guard.isRevoked).toBe(true);
    await guard.tick();
    expect(revoked).toHaveLength(1);
  });

  it('treats a device_not_active heartbeat error as a revocation', async () => {
    const { guard, db, revoked } = setup();
    db.rpcHandlers.heartbeat = () => ({ error: { message: 'device_not_active', code: '42501' } });
    await guard.tick();
    expect(revoked).toHaveLength(1);
  });

  it('does not revoke on transient database errors', async () => {
    const { guard, db, revoked } = setup();
    db.injectError = (table) => (table === 'devices' ? { message: 'connection reset' } : null);
    await guard.tick();
    expect(revoked).toEqual([]);
    expect(guard.isRevoked).toBe(false);
    db.injectError = undefined;
    db.rpcHandlers.heartbeat = () => ({ error: { message: 'network down' } });
    await guard.tick();
    expect(revoked).toEqual([]);
  });

  it('a lost login is not a revocation: no rows come back without a session, and the PC stays the Core', async () => {
    const { guard, db, revoked, dir, status, sessionLost } = setup();
    // signed out after a failed token refresh (a laptop waking up): row level security hides every row
    db.authUser = null;
    db.tables.devices = [];
    expect(await guard.check()).toMatchObject({ ok: 'unknown' });
    await guard.tick();
    expect(revoked).toEqual([]);
    expect(guard.isRevoked).toBe(false);
    expect(db.signedOut).toBe(false);
    expect(await new RevokedMarker(dir).has(DEVICE)).toBe(false);
    expect(status.lines.some((l) => l.type === 'revoked')).toBe(false);
    expect(sessionLost.n).toBeGreaterThan(0);
  });

  it('keeps checking on the heartbeat interval', async () => {
    const { db } = setup();
    const status = new MemoryStatusEmitter();
    const revoked: string[] = [];
    const g = new DeviceGuard({
      sb: db.asSb(),
      userId: USER,
      deviceId: DEVICE,
      marker: new RevokedMarker(mkdtempSync(join(tmpdir(), 'tarry-guard-'))),
      status,
      log: nullLogger,
      onRevoked: (r) => void revoked.push(r),
      intervalMs: 20,
    });
    g.start();
    // Wait on observable signals instead of fixed sleeps: wall-clock timing is unreliable under parallel load.
    await vi.waitFor(() => expect(db.rpcCalls.length).toBeGreaterThanOrEqual(2), { timeout: 5000, interval: 5 });
    db.tables.devices![0]!.revoked_at = '2026-12-05T00:00:00Z';
    await vi.waitFor(() => expect(revoked).toEqual(['revoked_at']), { timeout: 5000, interval: 5 });
    g.stop();
    expect(revoked).toEqual(['revoked_at']);
  });
});

describe('Runtime boot with AI turned off', () => {
  it('exits with EXIT.OK, and boots past the revocation check once AI is back on', async () => {
    const db = new FakeSupabase();
    db.seed('devices', [{ id: DEVICE, user_id: USER, is_core: false, revoked_at: null, public_key: 'pk', memory_enabled: true, type: 'pc' }]);
    boot.sb = db.asSb();
    const dir = mkdtempSync(join(tmpdir(), 'tarry-rt-'));
    const start = async () => {
      const status = new MemoryStatusEmitter();
      const exits: number[] = [];
      // the key does not match the row, so a boot that gets past the device check stops right there
      const config = testConfig({ stateDir: dir, device: { id: DEVICE, privateKey: Buffer.alloc(32, 1).toString('base64') } });
      const rt = new Runtime({ config, status, log: nullLogger, onExit: (c) => void exits.push(c) });
      expect(await rt.start()).toBe(false);
      await vi.waitFor(() => expect(exits).toHaveLength(1), { timeout: 5000, interval: 5 });
      return { status, exits };
    };

    const off = await start();
    expect(off.status.lines).toContainEqual({ type: 'revoked', reason: 'not_core', deviceId: DEVICE });
    expect(off.exits).toEqual([EXIT.OK]);
    expect(db.signedOut).toBe(false);

    db.tables.devices![0]!.is_core = true;
    const on = await start();
    expect(on.status.lines.some((l) => l.type === 'revoked')).toBe(false);
    expect(on.status.lines.find((l) => l.type === 'error')).toMatchObject({ code: 'device_key_mismatch' });
  });
});

describe('Runtime boot refuses a previously revoked device', () => {
  it('emits `revoked` and exits with EXIT.REVOKED before touching the network', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tarry-rt-'));
    await new RevokedMarker(dir).add(DEVICE);
    const status = new MemoryStatusEmitter();
    const exits: number[] = [];
    const rt = new Runtime({
      config: { ...testConfig({ stateDir: dir }), supabase: { url: 'http://127.0.0.1:1', anonKey: 'x' } },
      status,
      log: nullLogger,
      onExit: (c) => void exits.push(c),
    });
    expect(await rt.start()).toBe(false);
    expect(status.lines).toContainEqual({ type: 'revoked', reason: 'previously_revoked', deviceId: DEVICE });
    expect(exits).toEqual([EXIT.REVOKED]);
  });

  it('exits with EXIT.CONFIG on an invalid config', async () => {
    const status = new MemoryStatusEmitter();
    const exits: number[] = [];
    const rt = new Runtime({ config: { nope: true }, status, log: nullLogger, onExit: (c) => void exits.push(c) });
    expect(await rt.start()).toBe(false);
    await vi.waitFor(() => expect(exits).toEqual([EXIT.CONFIG]), { timeout: 5000, interval: 5 });
    expect(status.lines.find((l) => l.type === 'error')).toMatchObject({ code: 'config', fatal: true });
  });
});

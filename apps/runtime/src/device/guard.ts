import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CORE_HEARTBEAT_MS } from '@tarry/shared';
import { errMessage, type Logger } from '../log.js';
import type { StatusEmitter, StatusLine } from '../status.js';
import type { Sb } from '../supabase.js';

export interface DeviceRow {
  id: string;
  user_id: string;
  is_core: boolean;
  revoked_at: string | null;
  public_key: string | null;
  memory_enabled: boolean;
  memory_status?: string | null;
  type: string;
}

export type RevokedReason = Extract<StatusLine, { type: 'revoked' }>['reason'];

export type DeviceCheck = { ok: true; row: DeviceRow } | { ok: false; reason: RevokedReason } | { ok: 'unknown'; error: string };

/** Persistent list of device ids this machine must never serve again (PRD 4.2 force release). */
export class RevokedMarker {
  private readonly file: string;
  constructor(stateDir: string) {
    this.file = join(stateDir, 'revoked-devices.json');
  }
  async has(deviceId: string): Promise<boolean> {
    try {
      return ((JSON.parse(await readFile(this.file, 'utf8')) as string[]) ?? []).includes(deviceId);
    } catch {
      return false;
    }
  }
  async add(deviceId: string): Promise<void> {
    let list: string[] = [];
    try {
      list = JSON.parse(await readFile(this.file, 'utf8')) as string[];
    } catch {
      /* first revocation */
    }
    if (list.includes(deviceId)) return;
    list.push(deviceId);
    await mkdir(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(list), { mode: 0o600 });
    await rename(tmp, this.file);
  }
}

export interface DeviceGuardDeps {
  sb: Sb;
  userId: string;
  deviceId: string;
  marker: RevokedMarker;
  status: StatusEmitter;
  log: Logger;
  /** Called once when the device may no longer serve; after a real revocation the marker is written and the session signed out. */
  onRevoked: (reason: RevokedReason) => Promise<void> | void;
  onRow?: (row: DeviceRow) => void;
  /** The client has no valid login any more (a refresh that failed), so the device row cannot be read. */
  onSessionLost?: () => void;
  intervalMs?: number;
}

/**
 * All of a user's devices share one auth identity, so the runtime enforces force-release itself:
 * on startup and on every heartbeat it reads its own device row. `revoked_at` set or the row gone means
 * stop, sign out, tell the host, and never start again with this device id. `is_core` false alone means
 * the owner turned AI off on this PC: stop and tell the host, but keep what is needed to serve again.
 */
export class DeviceGuard {
  private timer: NodeJS.Timeout | null = null;
  private revoked = false;
  private busy = false;

  constructor(private readonly d: DeviceGuardDeps) {}

  get isRevoked(): boolean {
    return this.revoked;
  }

  /** Read the device row and judge it. Network/database errors are `unknown` (never a revocation). */
  async check(): Promise<DeviceCheck> {
    const { data, error } = await this.d.sb
      .from('devices')
      .select('id,user_id,is_core,revoked_at,public_key,memory_enabled,memory_status,type')
      .eq('id', this.d.deviceId)
      .maybeSingle();
    if (error) return { ok: 'unknown', error: error.message };
    if (!data || data.user_id !== this.d.userId) {
      // Without a login, row level security hides every row and the read comes back empty with no error.
      // That is a lost session (a token refresh that failed after sleep), not a released device.
      if (!(await this.signedIn())) {
        this.d.onSessionLost?.();
        return { ok: 'unknown', error: 'not signed in; the device row cannot be read' };
      }
      return { ok: false, reason: 'device_missing' };
    }
    if (data.revoked_at) return { ok: false, reason: 'revoked_at' };
    if (!data.is_core) return { ok: false, reason: 'not_core' };
    this.d.onRow?.(data as DeviceRow);
    return { ok: true, row: data as DeviceRow };
  }

  /** true only when the server confirms this client still acts as the device's owner */
  private async signedIn(): Promise<boolean> {
    try {
      const { data, error } = await this.d.sb.auth.getUser();
      return !error && data.user?.id === this.d.userId;
    } catch {
      return false;
    }
  }

  /** Notify, and unless the device was only demoted, persist and sign out first. Idempotent. */
  async revoke(reason: RevokedReason): Promise<void> {
    if (this.revoked) return;
    this.revoked = true;
    this.stop();
    this.d.log.warn('device revoked; shutting down', { reason });
    // Turning AI off and on again flips is_core, so a demotion must leave no trace.
    if (reason !== 'not_core') {
      await this.d.marker.add(this.d.deviceId).catch((e) => this.d.log.error('could not persist revoked marker', errMessage(e)));
      // 'local' only ends THIS device's session; the user's other devices stay signed in.
      await this.d.sb.auth.signOut({ scope: 'local' }).catch(() => undefined);
    }
    this.d.status.emit({ type: 'revoked', reason, deviceId: this.d.deviceId });
    await this.d.onRevoked(reason);
  }

  /** One heartbeat round: check the row first, then call the RPC. */
  async tick(): Promise<void> {
    if (this.revoked || this.busy) return;
    this.busy = true;
    try {
      const c = await this.check();
      if (c.ok === false) return await this.revoke(c.reason);
      if (c.ok === 'unknown') {
        this.d.log.warn('device row check failed', c.error);
        return;
      }
      const { error } = await this.d.sb.rpc('heartbeat', { p_device_id: this.d.deviceId });
      if (error) {
        // 42501 device_not_active: someone revoked between our read and the RPC.
        if (error.code === '42501' || /device_not_active/.test(error.message)) {
          const again = await this.check();
          if (again.ok === false) return await this.revoke(again.reason);
          return await this.revoke('revoked_at');
        }
        this.d.log.warn('heartbeat failed', error.message);
      }
    } catch (e) {
      this.d.log.warn('heartbeat error', errMessage(e));
    } finally {
      this.busy = false;
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.d.intervalMs ?? CORE_HEARTBEAT_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

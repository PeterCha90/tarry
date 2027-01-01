/**
 * TransferTracker: one SQLite-backed Durable Object per transfer (named `{user_id}:{transfer_id}`).
 *
 * Owns the authoritative state of a transfer: who must receive it (captured at upload time), who has
 * ACKed, and when it expires (retained files never do). `targets` only decides when the blob may go (everyone has it); reading is open
 * to every device of the account, since a device linked after the upload holds the same file key. Deletes the R2 object when every target device has ACKed (FILE-3) or
 * when the transfer expires (FILE-4), and mirrors its state to Supabase `file_transfers` from an alarm
 * so the mirror is retried durably with backoff (best effort, never blocks the request).
 */
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.js';
import {
  RETAINED_EXPIRES_AT,
  TRANSFER_TTL_MS,
  type AckResult,
  type TransferInfo,
  type TransferStatus,
} from './protocol.js';
import { createSupabase, SupabaseError, type FileTransferRow } from './supabase.js';

/** How long a finished transfer's (name-free) state is kept so late ACKs stay idempotent. */
export const FINISHED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_MIRROR_ATTEMPTS = 8;
const RETAINED_EXPIRES_AT_MS = Date.parse(RETAINED_EXPIRES_AT);

export interface RegisterInit {
  transferId: string;
  userId: string;
  r2Key: string;
  fileName: string | null;
  mimeType: string | null;
  size: number;
  uploaderDeviceId: string;
  /** All devices that must receive the file (the uploader is added and pre-ACKed). */
  targetDeviceIds: string[];
  /** When the object landed in R2 (ms); the 48 h TTL counts from here. */
  uploadedAtMs: number;
  /** Keep the blob until it is deleted (보관소 files). */
  retain?: boolean;
}

interface State {
  transferId: string;
  userId: string;
  r2Key: string;
  fileName: string | null;
  mimeType: string | null;
  size: number;
  uploaderDeviceId: string;
  targets: string[];
  acked: string[];
  status: TransferStatus;
  createdAt: number;
  expiresAt: number;
  finishedAt: number | null;
  objectDeleted: boolean;
  mirrorDirty: boolean;
  attempts: number;
  /** Optional: states written before this field existed read as false. */
  retain?: boolean;
  /** Set by `revive`, so work that started on the replaced state cannot write over the new one. */
  revivedAt?: number;
}

export type RegisterResult = { kind: 'ok'; info: TransferInfo } | { kind: 'conflict' };
export type DownloadCheck =
  | { kind: 'ok'; r2Key: string; fileName: string | null; mimeType: string | null }
  | { kind: 'not_found' }
  | { kind: 'gone' }
  | { kind: 'expired' };
export type AckOutcome =
  | { kind: 'ok'; result: AckResult }
  | { kind: 'not_found' }
  | { kind: 'expired' };
export type ExpireOutcome = 'expired' | 'already_finished' | 'missing' | 'retained';

export function backoffMs(attempts: number): number {
  return Math.min(5_000 * 2 ** attempts, 60 * 60 * 1000);
}

export class TransferTracker extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ensureSchema();
  }

  /** deleteAll() drops the table of a live instance too, so every access re-checks. */
  private ensureSchema(): void {
    this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS transfer (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL)');
  }

  // ---- persistence ----------------------------------------------------------------------------

  private load(): State | null {
    this.ensureSchema();
    const rows = this.ctx.storage.sql.exec<{ json: string }>('SELECT json FROM transfer WHERE id = 1').toArray();
    const row = rows[0];
    if (!row) return null;
    const state = JSON.parse(row.json) as State;
    // retained transfers saved before they stopped expiring still carry a 48 h expiry
    if (state.retain && state.status === 'active' && state.expiresAt !== RETAINED_EXPIRES_AT_MS) {
      state.expiresAt = RETAINED_EXPIRES_AT_MS;
      state.mirrorDirty = true;
      state.attempts = 0;
      this.save(state);
    }
    return state;
  }

  private replaced(state: State): boolean {
    this.ensureSchema();
    const row = this.ctx.storage.sql.exec<{ json: string }>('SELECT json FROM transfer WHERE id = 1').toArray()[0];
    return !!row && ((JSON.parse(row.json) as State).revivedAt ?? 0) > (state.revivedAt ?? 0);
  }

  private save(state: State): void {
    if (this.replaced(state)) return;
    this.ctx.storage.sql.exec(
      'INSERT INTO transfer (id, json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json',
      JSON.stringify(state),
    );
  }

  private static toInfo(s: State): TransferInfo {
    return {
      id: s.transferId,
      status: s.status,
      file_name: s.fileName,
      mime_type: s.mimeType,
      size: s.size,
      uploader_device_id: s.uploaderDeviceId,
      target_device_ids: s.targets,
      acked_device_ids: s.acked,
      pending_device_ids: s.status === 'completed' ? [] : s.targets.filter((d) => !s.acked.includes(d)),
      created_at: new Date(s.createdAt).toISOString(),
      expires_at: new Date(s.expiresAt).toISOString(),
    };
  }

  // ---- RPC: called by the Worker ---------------------------------------------------------------

  async register(init: RegisterInit): Promise<RegisterResult> {
    if (this.load()) return { kind: 'conflict' };
    return this.start(init);
  }

  /** The file was uploaded again under its old id: whatever was known about the transfer is replaced. */
  async revive(init: RegisterInit): Promise<RegisterResult> {
    return this.start(init, Date.now());
  }

  /** Whether an object stored at `storedAtMs` was never recorded here: not one a deletion has yet to remove. */
  async isStranded(storedAtMs: number): Promise<boolean> {
    const s = this.load();
    return !s || (s.status !== 'active' && (s.finishedAt ?? 0) < storedAtMs);
  }

  /** Adopts a stranded object. Checked again here, so a transfer recorded meanwhile is left alone. */
  async repair(init: RegisterInit, storedAtMs: number): Promise<void> {
    if (await this.isStranded(storedAtMs)) await this.start(init, Date.now());
  }

  private async start(init: RegisterInit, revivedAt?: number): Promise<RegisterResult> {
    const targets = [...new Set([...init.targetDeviceIds, init.uploaderDeviceId])];
    const state: State = {
      transferId: init.transferId,
      userId: init.userId,
      r2Key: init.r2Key,
      fileName: init.fileName,
      mimeType: init.mimeType,
      size: init.size,
      uploaderDeviceId: init.uploaderDeviceId,
      targets,
      acked: [init.uploaderDeviceId],
      status: 'active',
      createdAt: init.uploadedAtMs,
      expiresAt: init.retain ? RETAINED_EXPIRES_AT_MS : init.uploadedAtMs + TRANSFER_TTL_MS,
      finishedAt: null,
      objectDeleted: false,
      mirrorDirty: true,
      attempts: 0,
      ...(init.retain ? { retain: true } : {}),
      ...(revivedAt ? { revivedAt } : {}),
    };
    // Nobody else to deliver to: nothing to wait for, drop the object right away.
    if (!state.retain && targets.every((d) => state.acked.includes(d))) this.markFinished(state, 'completed');
    this.save(state);
    await this.deleteObjectIfNeeded(state);
    await this.reschedule(state);
    return { kind: 'ok', info: TransferTracker.toInfo(state) };
  }

  async getInfo(): Promise<TransferInfo | null> {
    const s = this.load();
    return s ? TransferTracker.toInfo(s) : null;
  }

  /**
   * Whether the blob can still be read. Any device of the owner may: this tracker is named by the user of the
   * caller's token, so only their devices ever reach it, and a PC or phone linked after the upload is not in
   * `targets`. Lazily expires overdue transfers.
   */
  async prepareDownload(): Promise<DownloadCheck> {
    const s = this.load();
    if (!s) return { kind: 'not_found' };
    if (s.status === 'active' && Date.now() >= s.expiresAt) await this.expireState(s);
    if (s.status === 'expired') return { kind: 'expired' };
    if (s.status !== 'active') return { kind: 'gone' };
    return { kind: 'ok', r2Key: s.r2Key, fileName: s.fileName, mimeType: s.mimeType };
  }

  /** The acking device is the authenticated token device, never client-supplied (no forged ACKs). */
  async ack(deviceId: string): Promise<AckOutcome> {
    const s = this.load();
    if (!s) return { kind: 'not_found' };
    if (s.status === 'active' && Date.now() >= s.expiresAt) await this.expireState(s);
    if (s.status === 'expired') return { kind: 'expired' };

    // A device linked after the upload was never waited for: its ACK is accepted and changes nothing.
    if (s.status === 'active' && s.targets.includes(deviceId) && !s.acked.includes(deviceId)) {
      s.acked.push(deviceId);
      s.mirrorDirty = true;
      if (!s.retain && s.targets.every((d) => s.acked.includes(d))) this.markFinished(s, 'completed');
      this.save(s);
      await this.deleteObjectIfNeeded(s);
      await this.reschedule(s);
    }
    const info = TransferTracker.toInfo(s);
    return { kind: 'ok', result: { id: info.id, status: info.status, acked_device_ids: info.acked_device_ids, pending_device_ids: info.pending_device_ids } };
  }

  /**
   * The owner deletes the file before its TTL (보관소 "delete file"). Any device of the user may do it: the tracker is
   * keyed by user, and a phone paired after the upload is not in `targets`. Idempotent for finished transfers.
   */
  async remove(): Promise<'ok' | 'not_found'> {
    const s = this.load();
    if (!s) return 'not_found';
    if (s.status === 'active') {
      this.markFinished(s, 'completed');
      this.save(s);
    }
    await this.deleteObjectIfNeeded(s);
    await this.reschedule(s);
    return 'ok';
  }

  /** Called by the hourly cron for transfers past their TTL. Retained ones are left alone. */
  async expire(now: number = Date.now()): Promise<ExpireOutcome> {
    const s = this.load();
    if (!s) return 'missing';
    if (s.retain && s.status === 'active') {
      await this.reschedule(s);
      return 'retained';
    }
    if (s.status !== 'active') {
      await this.deleteObjectIfNeeded(s);
      return 'already_finished';
    }
    await this.expireState(s, now);
    return 'expired';
  }

  /** Account deletion: wipe all state (the Worker removes the R2 object by prefix). */
  async purge(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // ---- internals -------------------------------------------------------------------------------

  /** Finished transfers keep no file name; they only exist so late ACKs/downloads answer correctly. */
  private markFinished(s: State, status: 'completed' | 'expired', now: number = Date.now()): void {
    s.status = status;
    s.finishedAt = now;
    s.mirrorDirty = true;
    s.objectDeleted = false;
  }

  private async expireState(s: State, now: number = Date.now()): Promise<void> {
    this.markFinished(s, 'expired', now);
    this.save(s);
    await this.deleteObjectIfNeeded(s);
    await this.reschedule(s);
  }

  private async deleteObjectIfNeeded(s: State): Promise<void> {
    if (s.status === 'active' || s.objectDeleted) return;
    try {
      await this.env.RELAY_BUCKET.delete(s.r2Key);
      s.objectDeleted = true;
      this.save(s);
    } catch (err) {
      console.error('relay: R2 delete failed, will retry from alarm', (err as Error).message);
    }
  }

  /** null: nothing left to do until someone calls. */
  private nextAlarmAt(s: State): number | null {
    const now = Date.now();
    if ((s.status !== 'active' && !s.objectDeleted) || s.mirrorDirty) return now + (s.attempts === 0 ? 0 : backoffMs(s.attempts));
    if (s.status === 'active') return s.retain ? null : s.expiresAt;
    return (s.finishedAt ?? now) + FINISHED_RETENTION_MS;
  }

  private async reschedule(s: State): Promise<void> {
    const at = this.nextAlarmAt(s);
    if (at === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(at);
  }

  private mirrorRow(s: State): FileTransferRow {
    // a deleted retained file must stop looking available to clients
    const ended = s.status === 'expired' || (s.retain && s.status !== 'active');
    const expiresAt = ended && s.finishedAt !== null ? Math.min(s.expiresAt, s.finishedAt) : s.expiresAt;
    return {
      id: s.transferId,
      user_id: s.userId,
      r2_key: s.r2Key,
      file_name: s.fileName,
      mime_type: s.mimeType,
      size: s.size,
      uploader_device_id: s.uploaderDeviceId,
      target_device_ids: s.targets,
      acked_device_ids: s.acked,
      // `file_transfers` has no status column: clients derive "expired" (FILE-5) from
      // expires_at <= now() while their device is not in acked_device_ids.
      expires_at: new Date(expiresAt).toISOString(),
      created_at: new Date(s.createdAt).toISOString(),
    };
  }

  override async alarm(): Promise<void> {
    const s = this.load();
    if (!s) return;
    let failed = false;

    if (s.status === 'active' && Date.now() >= s.expiresAt) {
      this.markFinished(s, 'expired');
      this.save(s);
    }
    await this.deleteObjectIfNeeded(s);
    if (s.status !== 'active' && !s.objectDeleted) failed = true;

    if (s.mirrorDirty) {
      const supabase = createSupabase(this.env);
      if (!supabase) {
        s.mirrorDirty = false;
      } else {
        try {
          await supabase.upsertFileTransfer(this.mirrorRow(s));
          s.mirrorDirty = false;
        } catch (err) {
          const permanent = err instanceof SupabaseError && !err.retriable;
          if (permanent || s.attempts + 1 >= MAX_MIRROR_ATTEMPTS) {
            console.error('relay: giving up mirroring transfer', s.transferId, (err as Error).message);
            s.mirrorDirty = false;
          } else {
            failed = true;
          }
        }
      }
    }

    // revived while mirroring: the new state scheduled its own alarm
    if (this.replaced(s)) return;

    s.attempts = failed ? s.attempts + 1 : 0;
    if (s.status !== 'active' && s.fileName !== null && !s.mirrorDirty) {
      s.fileName = null;
      s.mimeType = null;
    }
    if (s.status !== 'active' && s.objectDeleted && !s.mirrorDirty && Date.now() >= (s.finishedAt ?? 0) + FINISHED_RETENTION_MS) {
      await this.ctx.storage.deleteAll();
      return;
    }
    this.save(s);
    await this.reschedule(s);
  }
}

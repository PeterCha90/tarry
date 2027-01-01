import type { TransferTracker } from './transfer-tracker.js';

export interface Env {
  /** R2 bucket `tarry-relay`: temporary file transfers, keys `{user_id}/{transfer_id}`. */
  RELAY_BUCKET: R2Bucket;
  /** R2 bucket `tarry-memory-backups`: encrypted memory backups, keys `{user_id}/{backup_id}`. */
  BACKUP_BUCKET: R2Bucket;
  /** R2 bucket `tarry-releases`: desktop installers and the update manifest, keys `{folder}/{file}`. Read by anyone. */
  RELEASES_BUCKET: R2Bucket;
  /** One SQLite-backed Durable Object per transfer, named `{user_id}:{transfer_id}`. */
  TRANSFER_TRACKER: DurableObjectNamespace<TransferTracker>;

  /** Shared with the Supabase edge function `relay-token`. */
  RELAY_HMAC_SECRET: string;
  /** Used for the Supabase REST mirror and as the bearer for service-only endpoints. */
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;

  /** Optional numeric overrides (strings, as Wrangler vars). */
  MAX_FILE_BYTES?: string;
  MAX_BACKUP_BYTES?: string;
  QUOTA_BYTES?: string;
  /** ISO date. Transfers created before it may be sent again even over quota; unset means none. */
  BACKFILL_BEFORE?: string;
}

export function intVar(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

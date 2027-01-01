/**
 * Wire contract shared by the Worker and the fetch-based client.
 * Pure types/constants only: no runtime APIs, safe for browser / Tauri / React Native.
 */

/** FILE-7: per-file ceiling. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;
/** Backups travel through the Worker too, so they share the Worker body ceiling. */
export const MAX_BACKUP_BYTES = 100 * 1024 * 1024;
/** FILE-4: transfers are deleted this long after upload. */
export const TRANSFER_TTL_MS = 48 * 60 * 60 * 1000;
/** MEM-13: backups kept per user. */
export const BACKUP_RETENTION = 7;
/** Per-account ceiling on what the relay holds, counted from the stored object sizes. */
export const QUOTA_BYTES = 1_073_741_824;
/** A retained file that nothing refers to is kept this long, so its database row has time to arrive. */
export const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
export const MAX_EXISTS_IDS = 1000;
/** `expires_at` of a retained file. Clients derive "expired" from this column, so it cannot be null. */
export const RETAINED_EXPIRES_AT = '9999-12-31T00:00:00.000Z';

/** Request headers used by `POST /files`. */
export const HEADER_FILE_NAME = 'x-tarry-file-name';
export const HEADER_MIME_TYPE = 'x-tarry-mime-type';
/** Comma separated device ids. Only honoured when the Worker has no Supabase configured (local dev). */
export const HEADER_TARGET_DEVICES = 'x-tarry-target-devices';
/** `1`: keep the blob until it is deleted, even after every device acked (보관소 files are opened again later). */
export const HEADER_RETAIN = 'x-tarry-retain';

export type TransferStatus = 'active' | 'completed' | 'expired';

export interface TransferInfo {
  id: string;
  status: TransferStatus;
  file_name: string | null;
  mime_type: string | null;
  size: number;
  uploader_device_id: string;
  target_device_ids: string[];
  acked_device_ids: string[];
  /** Devices that still have to ACK. Empty when completed. */
  pending_device_ids: string[];
  created_at: string;
  expires_at: string;
}

export interface AckResult {
  id: string;
  status: TransferStatus;
  acked_device_ids: string[];
  pending_device_ids: string[];
}

export interface FilesExistsResult {
  missing: string[];
}

export interface UsageInfo {
  used_bytes: number;
  quota_bytes: number;
}

export interface BackupInfo {
  id: string;
  size: number;
  created_at: string;
}

export interface DeleteUserDataResult {
  transfers_deleted: number;
  backups_deleted: number;
}

export type RelayErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'gone'
  | 'expired'
  | 'length_required'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'bad_request'
  | 'upstream_unavailable'
  | 'quota_exceeded'
  | 'already_exists'
  | 'size_mismatch'
  | 'internal';

export interface RelayErrorBody {
  error: RelayErrorCode;
  message: string;
}

/** Relay token claims (HMAC-SHA256 signed, see token.ts). `exp` is unix seconds. */
export interface RelayClaims {
  user_id: string;
  device_id: string;
  exp: number;
}

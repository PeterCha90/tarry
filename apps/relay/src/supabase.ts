/**
 * Minimal Supabase PostgREST client (service role) for mirroring relay state into
 * `file_transfers` / `memory_backups` and for resolving a user's devices at upload time.
 */
import type { Env } from './env.js';

export class SupabaseError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'SupabaseError';
  }
  /** Network failures, 5xx, 408 and 429 may succeed later; other 4xx never will. */
  get retriable(): boolean {
    return this.status === 0 || this.status >= 500 || this.status === 408 || this.status === 429;
  }
}

export interface FileTransferRow {
  id: string;
  user_id: string;
  r2_key: string;
  file_name: string | null;
  mime_type: string | null;
  size: number;
  uploader_device_id: string;
  target_device_ids: string[];
  acked_device_ids: string[];
  expires_at: string;
  created_at: string;
}

export interface MemoryBackupRow {
  id: string;
  user_id: string;
  r2_key: string;
  size: number;
  created_at: string;
}

/** What a re-upload is checked against: the user's 보관소 row and the relay's own record of the transfer. */
export interface StoredTransfer {
  stored: boolean;
  /** Looked up by id alone: `user_id` may be another account, which the caller must refuse. */
  transfer: { user_id: string; size: number; created_at: string } | null;
}

export interface Supabase {
  /** Non-revoked device ids of the user. */
  listActiveDeviceIds(userId: string): Promise<string[]>;
  upsertFileTransfer(row: FileTransferRow): Promise<void>;
  /** Of `ids`, those that neither a 보관소 file nor a memo refers to. */
  unreferencedTransfers(ids: string[]): Promise<string[]>;
  findStoredTransfer(userId: string, id: string): Promise<StoredTransfer>;
  upsertMemoryBackup(row: MemoryBackupRow): Promise<void>;
  deleteMemoryBackups(userId: string, ids: string[]): Promise<void>;
}

export function createSupabase(env: Pick<Env, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY'>): Supabase | null {
  const base = env.SUPABASE_URL?.replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) return null;

  async function call(path: string, init: RequestInit & { headers?: Record<string, string> }): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${base}/rest/v1/${path}`, {
        ...init,
        headers: { apikey: key as string, authorization: `Bearer ${key}`, ...init.headers },
      });
    } catch (err) {
      throw new SupabaseError(`supabase request failed: ${(err as Error).message}`, 0);
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new SupabaseError(`supabase ${res.status}: ${detail.slice(0, 300)}`, res.status);
    }
    return res;
  }

  const upsert = async (table: string, row: object): Promise<void> => {
    const res = await call(`${table}?on_conflict=id`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(row),
    });
    await res.body?.cancel();
  };

  return {
    async listActiveDeviceIds(userId) {
      const res = await call(`devices?user_id=eq.${encodeURIComponent(userId)}&revoked_at=is.null&select=id`, {
        method: 'GET',
      });
      const rows = (await res.json()) as Array<{ id?: unknown }>;
      return rows.map((r) => r.id).filter((id): id is string => typeof id === 'string');
    },
    // Not a merge on `id`: this runs as service role, and a row must never move to another account.
    async upsertFileTransfer(row) {
      const headers = { 'content-type': 'application/json' };
      const inserted = await call('file_transfers?on_conflict=id&select=id', {
        method: 'POST',
        headers: { ...headers, prefer: 'resolution=ignore-duplicates,return=representation' },
        body: JSON.stringify(row),
      });
      if (((await inserted.json()) as unknown[]).length > 0) return;
      const updated = await call(`file_transfers?id=eq.${encodeURIComponent(row.id)}&user_id=eq.${encodeURIComponent(row.user_id)}`, {
        method: 'PATCH',
        headers: { ...headers, prefer: 'return=minimal' },
        body: JSON.stringify(row),
      });
      await updated.body?.cancel();
    },
    async unreferencedTransfers(ids) {
      const res = await call('rpc/unreferenced_transfers', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ p_ids: ids }),
      });
      const rows: unknown = await res.json();
      // anything but a list of ids must read as "could not check", never as "nothing refers to them"
      if (!Array.isArray(rows) || !rows.every((r) => typeof r === 'string')) {
        throw new SupabaseError('unexpected unreferenced_transfers response', 0);
      }
      return rows as string[];
    },
    async findStoredTransfer(userId, id) {
      const user = encodeURIComponent(userId);
      const transferId = encodeURIComponent(id);
      const get = async (path: string): Promise<unknown[]> => (await (await call(path, { method: 'GET' })).json()) as unknown[];
      const [files, transfers] = await Promise.all([
        get(`storage_files?user_id=eq.${user}&transfer_id=eq.${transferId}&select=id&limit=1`),
        get(`file_transfers?id=eq.${transferId}&select=user_id,size,created_at`),
      ]);
      return { stored: files.length > 0, transfer: (transfers[0] as StoredTransfer['transfer']) ?? null };
    },
    upsertMemoryBackup: (row) => upsert('memory_backups', row),
    async deleteMemoryBackups(userId, ids) {
      if (ids.length === 0) return;
      const list = ids.map((id) => encodeURIComponent(id)).join(',');
      const res = await call(`memory_backups?user_id=eq.${encodeURIComponent(userId)}&id=in.(${list})`, {
        method: 'DELETE',
        headers: { prefer: 'return=minimal' },
      });
      await res.body?.cancel();
    },
  };
}

/** Runs `fn` with exponential backoff while the failure is retriable. */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: { attempts?: number; baseMs?: number } = {},
): Promise<T> {
  const attempts = opts.attempts ?? 4;
  const base = opts.baseMs ?? 250;
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (err instanceof SupabaseError && !err.retriable) throw err;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, base * 2 ** i));
    }
  }
  throw lastErr;
}

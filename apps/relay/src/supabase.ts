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

export interface Supabase {
  /** Non-revoked device ids of the user. */
  listActiveDeviceIds(userId: string): Promise<string[]>;
  upsertFileTransfer(row: FileTransferRow): Promise<void>;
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
    upsertFileTransfer: (row) => upsert('file_transfers', row),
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

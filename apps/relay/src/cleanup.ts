import type { Env } from './env.js';
import { trackerFor } from './files.js';
import { TRANSFER_TTL_MS, type DeleteUserDataResult } from './protocol.js';
import { isUuid } from './token.js';

export interface CleanupResult {
  scanned: number;
  expired: number;
}

/**
 * Hourly cron (PRD 7.3: TTL enforcement lives on the server). Deletes every relay object older than
 * 72 h and tells its tracker to mark the transfer expired (FILE-5). Backups are never touched.
 * `now` is injectable for tests.
 */
export async function runCleanup(env: Env, now: number = Date.now()): Promise<CleanupResult> {
  const cutoff = now - TRANSFER_TTL_MS;
  const result: CleanupResult = { scanned: 0, expired: 0 };
  let cursor: string | undefined;
  do {
    const page = await env.RELAY_BUCKET.list({ cursor });
    const stale: string[] = [];
    for (const obj of page.objects) {
      result.scanned++;
      if (obj.uploaded.getTime() > cutoff) continue;
      const [userId, transferId, ...rest] = obj.key.split('/');
      if (rest.length === 0 && isUuid(userId) && isUuid(transferId)) {
        try {
          await trackerFor(env, userId, transferId).expire(now);
        } catch (err) {
          console.error('relay: tracker expire failed', obj.key, (err as Error).message);
        }
      }
      stale.push(obj.key);
    }
    // Delete directly as well: covers orphans without tracker state and tracker failures.
    if (stale.length > 0) {
      await env.RELAY_BUCKET.delete(stale);
      result.expired += stale.length;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return result;
}

async function deleteByPrefix(bucket: R2Bucket, prefix: string, onKeys?: (keys: string[]) => Promise<void>): Promise<number> {
  let count = 0;
  for (;;) {
    // Always list from the start: deleted keys disappear, so no cursor is needed.
    const page = await bucket.list({ prefix, limit: 1000 });
    if (page.objects.length === 0) return count;
    const keys = page.objects.map((o) => o.key);
    await onKeys?.(keys);
    await bucket.delete(keys);
    count += keys.length;
    if (!page.truncated && keys.length < 1000) {
      return count;
    }
  }
}

/** DELETE /users/:id/data: account deletion removes every relay object and backup of the user. */
export async function deleteUserData(env: Env, userId: string): Promise<DeleteUserDataResult> {
  const prefix = `${userId}/`;
  const transfers_deleted = await deleteByPrefix(env.RELAY_BUCKET, prefix, async (keys) => {
    for (const key of keys) {
      const transferId = key.slice(prefix.length);
      if (isUuid(transferId)) await trackerFor(env, userId, transferId).purge();
    }
  });
  const backups_deleted = await deleteByPrefix(env.BACKUP_BUCKET, prefix);
  return { transfers_deleted, backups_deleted };
}

import type { Env } from './env.js';
import { trackerFor } from './files.js';
import { ORPHAN_GRACE_MS, TRANSFER_TTL_MS, type DeleteUserDataResult } from './protocol.js';
import { createSupabase } from './supabase.js';
import { isUuid } from './token.js';

export interface CleanupResult {
  scanned: number;
  expired: number;
}

/** Ids per `unreferenced_transfers` call. */
const OWNER_CHECK_BATCH = 500;

interface Kept {
  key: string;
  userId: string;
  transferId: string;
}

/**
 * Hourly cron. Temporary transfers are deleted 48 h after upload (FILE-4 / FILE-5). Retained files stay until
 * their owner deletes them; one that nothing refers to any more goes after a day. Backups are never touched.
 * `now` is injectable for tests.
 */
export async function runCleanup(env: Env, now: number = Date.now()): Promise<CleanupResult> {
  const cutoff = now - TRANSFER_TTL_MS;
  const graceCutoff = now - ORPHAN_GRACE_MS;
  const result: CleanupResult = { scanned: 0, expired: 0 };
  const kept: Kept[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.RELAY_BUCKET.list({ cursor, include: ['customMetadata'] });
    const stale: string[] = [];
    for (const obj of page.objects) {
      result.scanned++;
      const uploaded = obj.uploaded.getTime();
      const [userId, transferId, ...rest] = obj.key.split('/');
      const ref = rest.length === 0 && isUuid(userId) && isUuid(transferId) ? { key: obj.key, userId, transferId } : null;
      // absent on objects stored before this was recorded: only their tracker knows
      const retain = obj.customMetadata?.retain;
      if (retain === '1') {
        if (ref && uploaded <= graceCutoff) kept.push(ref);
        continue;
      }
      if (uploaded > cutoff) continue;
      if (ref) {
        try {
          if ((await trackerFor(env, ref.userId, ref.transferId).expire(now)) === 'retained') {
            kept.push(ref);
            continue;
          }
        } catch (err) {
          console.error('relay: tracker expire failed', obj.key, (err as Error).message);
          if (retain === undefined) continue; // might be a kept file: try again next hour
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
  result.expired += await deleteUnreferenced(env, kept);
  return result;
}

/** Deletes only what the database positively reports as unreferenced. */
async function deleteUnreferenced(env: Env, kept: Kept[]): Promise<number> {
  const supabase = createSupabase(env);
  if (!supabase) return 0;
  let deleted = 0;
  for (let i = 0; i < kept.length; i += OWNER_CHECK_BATCH) {
    const batch = kept.slice(i, i + OWNER_CHECK_BATCH);
    let orphans: Set<string>;
    try {
      orphans = new Set(await supabase.unreferencedTransfers(batch.map((k) => k.transferId)));
    } catch (err) {
      console.error('relay: owner check failed, keeping files', (err as Error).message);
      continue;
    }
    const gone = batch.filter((k) => orphans.has(k.transferId));
    if (gone.length === 0) continue;
    for (const k of gone) {
      try {
        await trackerFor(env, k.userId, k.transferId).remove();
      } catch (err) {
        console.error('relay: tracker remove failed', k.key, (err as Error).message);
      }
    }
    await env.RELAY_BUCKET.delete(gone.map((k) => k.key));
    deleted += gone.length;
  }
  return deleted;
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

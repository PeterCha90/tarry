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

interface Listed {
  key: string;
  uploaded: number;
}

interface Kept extends Listed {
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
    // with metadata included a page holds far fewer than 1000 objects
    const page = await env.RELAY_BUCKET.list({ cursor, include: ['customMetadata'] });
    const stale: Listed[] = [];
    for (const obj of page.objects) {
      result.scanned++;
      const uploaded = obj.uploaded.getTime();
      const [userId, transferId, ...rest] = obj.key.split('/');
      const ref = rest.length === 0 && isUuid(userId) && isUuid(transferId) ? { key: obj.key, uploaded, userId, transferId } : null;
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
      stale.push({ key: obj.key, uploaded });
    }
    // Delete directly as well: covers orphans without tracker state and tracker failures.
    result.expired += await deleteUnchanged(env, cursor, stale);
    // checked as the listing goes, so candidates never pile up for the whole bucket
    while (kept.length >= OWNER_CHECK_BATCH) result.expired += await deleteUnreferenced(env, kept.splice(0, OWNER_CHECK_BATCH));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (kept.length > 0) result.expired += await deleteUnreferenced(env, kept);
  return result;
}

/**
 * Deletes listed objects, except one stored again since (a file sent back after its tracker let the old object go).
 * The page is listed again right before deleting; returns how many of the listed objects are gone.
 */
async function deleteUnchanged(env: Env, cursor: string | undefined, listed: Listed[]): Promise<number> {
  if (listed.length === 0) return 0;
  const now = new Map((await env.RELAY_BUCKET.list({ cursor })).objects.map((o) => [o.key, o.uploaded.getTime()]));
  const same = listed.filter((l) => now.get(l.key) === l.uploaded).map((l) => l.key);
  if (same.length > 0) await env.RELAY_BUCKET.delete(same);
  return listed.filter((l) => (now.get(l.key) ?? l.uploaded) === l.uploaded).length;
}

/** Deletes only what the database positively reports as unreferenced. */
async function deleteUnreferenced(env: Env, batch: Kept[]): Promise<number> {
  const supabase = createSupabase(env);
  if (!supabase) return 0;
  let orphans: Set<string>;
  try {
    orphans = new Set(await supabase.unreferencedTransfers(batch.map((k) => k.transferId)));
  } catch (err) {
    console.error('relay: owner check failed, keeping files', (err as Error).message);
    return 0;
  }
  const gone = batch.filter((k) => orphans.has(k.transferId));
  const doomed: string[] = [];
  for (const k of gone) {
    try {
      await trackerFor(env, k.userId, k.transferId).remove();
    } catch (err) {
      console.error('relay: tracker remove failed', k.key, (err as Error).message);
    }
    // the tracker may already have let the object go, and it may have been sent again since
    const current = await env.RELAY_BUCKET.head(k.key);
    if (current?.uploaded.getTime() === k.uploaded) doomed.push(k.key);
  }
  if (doomed.length > 0) await env.RELAY_BUCKET.delete(doomed);
  return gone.length;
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

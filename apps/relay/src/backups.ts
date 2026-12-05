import { intVar, type Env } from './env.js';
import { HttpError, json, objectResponse, streamRequestToR2 } from './http.js';
import { BACKUP_RETENTION, MAX_BACKUP_BYTES, type BackupInfo, type RelayClaims } from './protocol.js';
import { createSupabase, withRetry } from './supabase.js';
import { isUuid } from './token.js';

const backupKey = (userId: string, id: string): string => `${userId}/${id}`;

/** All of a user's backups, newest first. */
async function listBackups(env: Env, userId: string): Promise<Array<BackupInfo & { key: string }>> {
  const out: Array<BackupInfo & { key: string }> = [];
  let cursor: string | undefined;
  do {
    const page = await env.BACKUP_BUCKET.list({ prefix: `${userId}/`, cursor });
    for (const o of page.objects) {
      const id = o.key.slice(userId.length + 1);
      if (isUuid(id)) out.push({ id, key: o.key, size: o.size, created_at: o.uploaded.toISOString() });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : b.id.localeCompare(a.id)));
}

function mirror(env: Env, ctx: ExecutionContext, task: (s: NonNullable<ReturnType<typeof createSupabase>>) => Promise<void>): void {
  const supabase = createSupabase(env);
  if (!supabase) return;
  ctx.waitUntil(
    withRetry(() => task(supabase)).catch((err: Error) => console.error('relay: backup mirror failed', err.message)),
  );
}

/** POST /backups */
export async function uploadBackup(request: Request, env: Env, ctx: ExecutionContext, claims: RelayClaims): Promise<Response> {
  const maxBytes = Math.min(intVar(env.MAX_BACKUP_BYTES, MAX_BACKUP_BYTES), MAX_BACKUP_BYTES);
  const id = crypto.randomUUID();
  const key = backupKey(claims.user_id, id);
  const object = await streamRequestToR2(request, env.BACKUP_BUCKET, key, maxBytes, {
    user_id: claims.user_id,
    device_id: claims.device_id,
  });
  const created_at = object.uploaded.toISOString();
  mirror(env, ctx, (s) => s.upsertMemoryBackup({ id, user_id: claims.user_id, r2_key: key, size: object.size, created_at }));

  // MEM-13: keep only the newest BACKUP_RETENTION per user.
  const stale = (await listBackups(env, claims.user_id)).slice(BACKUP_RETENTION);
  if (stale.length > 0) {
    await env.BACKUP_BUCKET.delete(stale.map((b) => b.key));
    const staleIds = stale.map((b) => b.id);
    mirror(env, ctx, (s) => s.deleteMemoryBackups(claims.user_id, staleIds));
  }
  const info: BackupInfo = { id, size: object.size, created_at };
  return json(201, info);
}

/** GET /backups */
export async function listBackupsResponse(env: Env, claims: RelayClaims): Promise<Response> {
  const backups = (await listBackups(env, claims.user_id)).map(({ id, size, created_at }) => ({ id, size, created_at }));
  return json(200, { backups });
}

/** GET /backups/:id */
export async function downloadBackup(request: Request, env: Env, claims: RelayClaims, id: string): Promise<Response> {
  if (!isUuid(id)) throw new HttpError(404, 'not_found', 'backup not found');
  const obj = await env.BACKUP_BUCKET.get(backupKey(claims.user_id, id), request.headers.has('range') ? { range: request.headers } : undefined);
  if (!obj) throw new HttpError(404, 'not_found', 'backup not found');
  return objectResponse(obj as R2ObjectBody, request, {});
}

/** DELETE /backups/:id */
export async function deleteBackup(env: Env, ctx: ExecutionContext, claims: RelayClaims, id: string): Promise<Response> {
  if (!isUuid(id)) throw new HttpError(404, 'not_found', 'backup not found');
  const key = backupKey(claims.user_id, id);
  if (!(await env.BACKUP_BUCKET.head(key))) throw new HttpError(404, 'not_found', 'backup not found');
  await env.BACKUP_BUCKET.delete(key);
  mirror(env, ctx, (s) => s.deleteMemoryBackups(claims.user_id, [id]));
  return new Response(null, { status: 204 });
}

import { intVar, type Env } from './env.js';
import { cleanFileName, HttpError, json, objectResponse, streamRequestToR2 } from './http.js';
import {
  HEADER_FILE_NAME,
  HEADER_MIME_TYPE,
  HEADER_RETAIN,
  HEADER_TARGET_DEVICES,
  MAX_EXISTS_IDS,
  MAX_FILE_BYTES,
  type FilesExistsResult,
  type RelayClaims,
} from './protocol.js';
import { createSupabase, SupabaseError } from './supabase.js';
import type { RegisterInit } from './transfer-tracker.js';
import { isUuid } from './token.js';
import { assertWithinQuota, listUserObjects } from './usage.js';

export function trackerName(userId: string, transferId: string): string {
  return `${userId}:${transferId}`;
}

export function trackerFor(env: Env, userId: string, transferId: string) {
  return env.TRANSFER_TRACKER.get(env.TRANSFER_TRACKER.idFromName(trackerName(userId, transferId)));
}

export const relayKey = (userId: string, transferId: string): string => `${userId}/${transferId}`;

/** Target devices are resolved server-side (authoritative) so a client cannot narrow or forge them. */
async function resolveTargets(request: Request, env: Env, claims: RelayClaims): Promise<string[]> {
  const supabase = createSupabase(env);
  if (supabase) {
    try {
      return await supabase.listActiveDeviceIds(claims.user_id);
    } catch (err) {
      if (err instanceof SupabaseError) throw new HttpError(503, 'upstream_unavailable', 'device lookup failed, retry later');
      throw err;
    }
  }
  // Local dev without Supabase: trust the caller-provided list (still scoped to their own user).
  const raw = request.headers.get(HEADER_TARGET_DEVICES) ?? '';
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(isUuid);
}

const maxFileBytes = (env: Env): number => Math.min(intVar(env.MAX_FILE_BYTES, MAX_FILE_BYTES), MAX_FILE_BYTES);

/** Content-Length when usable, after refusing an oversized one before R2 or Supabase are touched. */
function declaredLength(request: Request, maxBytes: number): number | null {
  const raw = request.headers.get('content-length');
  if (raw === null || !/^\d+$/.test(raw)) return null;
  const length = Number(raw);
  if (length > maxBytes) throw new HttpError(413, 'payload_too_large', `payload exceeds ${maxBytes} bytes`);
  return length;
}

function uploadMeta(request: Request): { fileName: string | null; mimeType: string | null } {
  return {
    fileName: cleanFileName(request.headers.get(HEADER_FILE_NAME)),
    mimeType: request.headers.get(HEADER_MIME_TYPE)?.slice(0, 255) || null,
  };
}

const objectMetadata = (userId: string, transferId: string, retain: boolean): Record<string, string> => ({
  user_id: userId,
  transfer_id: transferId,
  // the sweep reads this to tell kept files from temporary ones without waking their trackers
  retain: retain ? '1' : '0',
});

/** Recounts once the object is stored (uploads can race past the first check) and records the transfer. */
async function commitUpload(env: Env, claims: RelayClaims, init: RegisterInit, opts: { revive: boolean; enforceQuota: boolean }) {
  try {
    if (opts.enforceQuota) await assertWithinQuota(env, claims.user_id);
    const tracker = trackerFor(env, claims.user_id, init.transferId);
    const result = opts.revive ? await tracker.revive(init) : await tracker.register(init);
    if (result.kind !== 'ok') throw new Error('transfer id collision');
    return result.info;
  } catch (err) {
    await env.RELAY_BUCKET.delete(init.r2Key).catch(() => undefined);
    if (err instanceof HttpError) throw err;
    console.error('relay: register failed', (err as Error).message);
    throw new HttpError(500, 'internal', 'could not register transfer');
  }
}

/** POST /files */
export async function uploadFile(request: Request, env: Env, claims: RelayClaims): Promise<Response> {
  const maxBytes = maxFileBytes(env);
  const length = declaredLength(request, maxBytes);
  if (length !== null) await assertWithinQuota(env, claims.user_id, length);
  const targets = await resolveTargets(request, env, claims);

  const transferId = crypto.randomUUID();
  const key = relayKey(claims.user_id, transferId);
  const retain = request.headers.get(HEADER_RETAIN) === '1';
  const object = await streamRequestToR2(request, env.RELAY_BUCKET, key, maxBytes, objectMetadata(claims.user_id, transferId, retain));

  const info = await commitUpload(
    env,
    claims,
    {
      transferId,
      userId: claims.user_id,
      r2Key: key,
      ...uploadMeta(request),
      size: object.size,
      uploaderDeviceId: claims.device_id,
      targetDeviceIds: targets,
      uploadedAtMs: object.uploaded.getTime(),
      retain,
    },
    { revive: false, enforceQuota: true },
  );
  return json(201, info);
}

/**
 * A kept file can be left in R2 unknown to its tracker when an upload dies half way. It would then be unreadable
 * for good (the sweep keeps it, and it cannot be sent again), so it is recorded from the object itself.
 */
function repairInit(
  claims: RelayClaims,
  id: string,
  object: R2Object,
  request: Request,
  createdAt = Number(object.customMetadata?.created_at ?? NaN),
): RegisterInit {
  return {
    transferId: id,
    userId: claims.user_id,
    r2Key: object.key,
    ...uploadMeta(request),
    size: object.size,
    uploaderDeviceId: claims.device_id,
    targetDeviceIds: [],
    uploadedAtMs: Number.isNaN(createdAt) ? object.uploaded.getTime() : createdAt,
    retain: true,
  };
}

/** POST /files/exists: which of these the relay no longer has. Only the caller's own objects count. */
export async function filesExist(request: Request, env: Env, claims: RelayClaims): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
  const ids: unknown = body?.ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_EXISTS_IDS || !ids.every((id) => typeof id === 'string' && isUuid(id))) {
    throw new HttpError(400, 'bad_request', `ids must be 1 to ${MAX_EXISTS_IDS} uuids`);
  }
  const stored = await listUserObjects(env, claims.user_id);
  const result: FilesExistsResult = { missing: (ids as string[]).filter((id) => !stored.has(id.toLowerCase())) };
  return json(200, result);
}

/** POST /files/:id: a device that still has a 보관소 file sends it again under the same id. */
export async function restoreFile(request: Request, env: Env, claims: RelayClaims, rawId: string): Promise<Response> {
  if (!isUuid(rawId)) throw new HttpError(404, 'not_found', 'file not found');
  const id = rawId.toLowerCase();
  const maxBytes = maxFileBytes(env);
  const length = declaredLength(request, maxBytes);

  const supabase = createSupabase(env);
  // without the database there is no way to tell that the caller owns such a file
  if (!supabase) throw new HttpError(404, 'not_found', 'file not found');
  let found;
  try {
    found = await supabase.findStoredTransfer(claims.user_id, id);
  } catch (err) {
    if (err instanceof SupabaseError) throw new HttpError(503, 'upstream_unavailable', 'file lookup failed, retry later');
    throw err;
  }
  const previous = found.transfer;
  if (!found.stored || (previous && previous.user_id !== claims.user_id)) throw new HttpError(404, 'not_found', 'file not found');

  // Files from before the cutoff were accepted when there was no quota, so taking them back ignores it.
  // A cutoff that is not in the past would exempt uploads made from now on, so it exempts nothing.
  const createdAt = previous ? Date.parse(previous.created_at) : NaN;
  const cutoff = Date.parse(env.BACKFILL_BEFORE ?? '');
  const exempt = cutoff <= Date.now() && createdAt < cutoff;

  const key = relayKey(claims.user_id, id);
  const existing = await env.RELAY_BUCKET.head(key);
  if (existing) {
    const tracker = trackerFor(env, claims.user_id, id);
    const storedAt = existing.uploaded.getTime();
    if (existing.customMetadata?.retain === '1' && (await tracker.isStranded(storedAt))) {
      // the upload that left it never reached its quota recount
      if (!exempt) {
        try {
          await assertWithinQuota(env, claims.user_id);
        } catch (err) {
          if (err instanceof HttpError) await env.RELAY_BUCKET.delete(key);
          throw err;
        }
      }
      await tracker.repair(repairInit(claims, id, existing, request, Number.isNaN(createdAt) ? undefined : createdAt), storedAt);
    }
    throw new HttpError(409, 'already_exists', 'the file is already stored');
  }
  if (previous && length !== null && length !== previous.size) {
    throw new HttpError(409, 'size_mismatch', 'the file differs in size from the one stored before');
  }

  if (!exempt && length !== null) await assertWithinQuota(env, claims.user_id, length);
  const targets = await resolveTargets(request, env, claims);

  const metadata = objectMetadata(claims.user_id, id, true);
  if (!Number.isNaN(createdAt)) metadata.created_at = String(createdAt);
  const object = await streamRequestToR2(request, env.RELAY_BUCKET, key, maxBytes, metadata, true);
  const info = await commitUpload(
    env,
    claims,
    {
      transferId: id,
      userId: claims.user_id,
      r2Key: key,
      ...uploadMeta(request),
      size: object.size,
      uploaderDeviceId: claims.device_id,
      targetDeviceIds: targets,
      // the original date keeps the file's exemption if it ever has to be sent again
      uploadedAtMs: Number.isNaN(createdAt) ? object.uploaded.getTime() : createdAt,
      retain: true,
    },
    { revive: true, enforceQuota: !exempt },
  );
  return json(200, info);
}

/** GET /files/:id */
export async function downloadFile(request: Request, env: Env, claims: RelayClaims, id: string): Promise<Response> {
  if (!isUuid(id)) throw new HttpError(404, 'not_found', 'transfer not found');
  const tracker = trackerFor(env, claims.user_id, id);
  let check = await tracker.prepareDownload();
  if (check.kind !== 'ok') {
    const object = await env.RELAY_BUCKET.head(relayKey(claims.user_id, id));
    if (object?.customMetadata?.retain === '1') {
      await tracker.repair(repairInit(claims, id, object, request), object.uploaded.getTime());
      check = await tracker.prepareDownload();
    }
  }
  switch (check.kind) {
    case 'not_found':
      throw new HttpError(404, 'not_found', 'transfer not found');
    case 'expired':
      throw new HttpError(410, 'expired', 'transfer expired');
    case 'gone':
      throw new HttpError(410, 'gone', 'transfer already delivered and deleted');
    case 'ok':
      break;
  }
  const obj = await env.RELAY_BUCKET.get(check.r2Key, request.headers.has('range') ? { range: request.headers } : undefined);
  if (!obj) throw new HttpError(410, 'gone', 'transfer data is no longer available');
  const extra: Record<string, string> = {};
  if (check.fileName) extra[HEADER_FILE_NAME] = encodeURIComponent(check.fileName);
  if (check.mimeType) extra[HEADER_MIME_TYPE] = check.mimeType;
  return objectResponse(obj as R2ObjectBody, request, extra);
}

/** DELETE /files/:id: removes the blob now (the user deleted the file). 404 when the relay never had it. */
export async function deleteFile(env: Env, claims: RelayClaims, id: string): Promise<Response> {
  if (!isUuid(id)) throw new HttpError(404, 'not_found', 'transfer not found');
  const outcome = await trackerFor(env, claims.user_id, id).remove();
  if (outcome === 'not_found') throw new HttpError(404, 'not_found', 'transfer not found');
  return new Response(null, { status: 204 });
}

/** POST /files/:id/ack */
export async function ackFile(env: Env, claims: RelayClaims, id: string): Promise<Response> {
  if (!isUuid(id)) throw new HttpError(404, 'not_found', 'transfer not found');
  const outcome = await trackerFor(env, claims.user_id, id).ack(claims.device_id);
  switch (outcome.kind) {
    case 'not_found':
      throw new HttpError(404, 'not_found', 'transfer not found');
    case 'expired':
      throw new HttpError(410, 'expired', 'transfer expired');
    case 'ok':
      return json(200, outcome.result);
  }
}

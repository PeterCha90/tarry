import { intVar, type Env } from './env.js';
import { cleanFileName, HttpError, json, objectResponse, streamRequestToR2 } from './http.js';
import {
  HEADER_FILE_NAME,
  HEADER_MIME_TYPE,
  HEADER_RETAIN,
  HEADER_TARGET_DEVICES,
  MAX_FILE_BYTES,
  type RelayClaims,
} from './protocol.js';
import { createSupabase, SupabaseError } from './supabase.js';
import { isUuid } from './token.js';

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

/** POST /files */
export async function uploadFile(request: Request, env: Env, claims: RelayClaims): Promise<Response> {
  const maxBytes = Math.min(intVar(env.MAX_FILE_BYTES, MAX_FILE_BYTES), MAX_FILE_BYTES);
  // Cheap checks first so oversized/invalid uploads never touch R2 or Supabase.
  const declared = request.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    throw new HttpError(413, 'payload_too_large', `payload exceeds ${maxBytes} bytes`);
  }
  const targets = await resolveTargets(request, env, claims);

  const transferId = crypto.randomUUID();
  const key = relayKey(claims.user_id, transferId);
  const fileName = cleanFileName(request.headers.get(HEADER_FILE_NAME));
  const mimeType = request.headers.get(HEADER_MIME_TYPE)?.slice(0, 255) || null;
  const retain = request.headers.get(HEADER_RETAIN) === '1';

  const object = await streamRequestToR2(request, env.RELAY_BUCKET, key, maxBytes, {
    user_id: claims.user_id,
    transfer_id: transferId,
  });

  try {
    const result = await trackerFor(env, claims.user_id, transferId).register({
      transferId,
      userId: claims.user_id,
      r2Key: key,
      fileName,
      mimeType,
      size: object.size,
      uploaderDeviceId: claims.device_id,
      targetDeviceIds: targets,
      uploadedAtMs: object.uploaded.getTime(),
      retain,
    });
    if (result.kind !== 'ok') throw new Error('transfer id collision');
    return json(201, result.info);
  } catch (err) {
    await env.RELAY_BUCKET.delete(key).catch(() => undefined);
    console.error('relay: register failed', (err as Error).message);
    throw new HttpError(500, 'internal', 'could not register transfer');
  }
}

/** GET /files/:id */
export async function downloadFile(request: Request, env: Env, claims: RelayClaims, id: string): Promise<Response> {
  if (!isUuid(id)) throw new HttpError(404, 'not_found', 'transfer not found');
  const check = await trackerFor(env, claims.user_id, id).prepareDownload(claims.device_id);
  switch (check.kind) {
    case 'not_found':
      throw new HttpError(404, 'not_found', 'transfer not found');
    case 'forbidden':
      throw new HttpError(403, 'forbidden', 'this device is not a recipient of the transfer');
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
    case 'forbidden':
      throw new HttpError(403, 'forbidden', 'this device is not a recipient of the transfer');
    case 'expired':
      throw new HttpError(410, 'expired', 'transfer expired');
    case 'ok':
      return json(200, outcome.result);
  }
}

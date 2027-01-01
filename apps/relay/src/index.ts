import { deleteBackup, downloadBackup, listBackupsResponse, uploadBackup } from './backups.js';
import { deleteUserData, runCleanup } from './cleanup.js';
import type { Env } from './env.js';
import { ackFile, deleteFile, downloadFile, filesExist, restoreFile, uploadFile } from './files.js';
import { errorResponse, HttpError, json, preflight, requireService, requireUser, withCors } from './http.js';
import { downloadRelease } from './releases.js';
import { isUuid } from './token.js';
import { usageResponse } from './usage.js';

export { TransferTracker } from './transfer-tracker.js';
export type { Env } from './env.js';

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;
  const segments = url.pathname.split('/').filter(Boolean);
  const [root, id, action, ...extra] = segments;

  if (method === 'OPTIONS') return preflight();
  if (root === 'health' && segments.length === 1) {
    if (method !== 'GET') throw new HttpError(405, 'bad_request', 'method not allowed');
    return json(200, { ok: true });
  }
  if (extra.length > 0) throw new HttpError(404, 'not_found', 'not found');

  if (root === 'files') {
    if (segments.length === 1 && method === 'POST') return uploadFile(request, env, await requireUser(request, env));
    if (segments.length === 2 && method === 'POST' && id === 'exists') return filesExist(request, env, await requireUser(request, env));
    if (segments.length === 2 && method === 'POST' && id) return restoreFile(request, env, await requireUser(request, env), id);
    if (segments.length === 2 && method === 'GET' && id) return downloadFile(request, env, await requireUser(request, env), id);
    if (segments.length === 2 && method === 'DELETE' && id) return deleteFile(env, await requireUser(request, env), id);
    if (segments.length === 3 && action === 'ack' && method === 'POST' && id) return ackFile(env, await requireUser(request, env), id);
  } else if (root === 'usage') {
    if (segments.length === 1 && method === 'GET') return usageResponse(env, await requireUser(request, env));
  } else if (root === 'releases') {
    // public: the desktop app asks before anyone is signed in
    if (segments.length === 3 && method === 'GET' && id && action) return downloadRelease(request, env, id, action);
  } else if (root === 'backups') {
    if (segments.length === 1 && method === 'POST') return uploadBackup(request, env, ctx, await requireUser(request, env));
    if (segments.length === 1 && method === 'GET') return listBackupsResponse(env, await requireUser(request, env));
    if (segments.length === 2 && method === 'GET' && id) return downloadBackup(request, env, await requireUser(request, env), id);
    if (segments.length === 2 && method === 'DELETE' && id) return deleteBackup(env, ctx, await requireUser(request, env), id);
  } else if (root === 'users' && action === 'data' && segments.length === 3 && method === 'DELETE') {
    await requireService(request, env);
    if (!isUuid(id)) throw new HttpError(400, 'bad_request', 'invalid user id');
    return json(200, await deleteUserData(env, id.toLowerCase()));
  }
  throw new HttpError(404, 'not_found', 'not found');
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    try {
      return withCors(await route(request, env, ctx));
    } catch (err) {
      if (err instanceof HttpError) return withCors(errorResponse(err));
      console.error('relay: unhandled error', err instanceof Error ? err.stack : err);
      return withCors(errorResponse(new HttpError(500, 'internal', 'internal error')));
    }
  },

  async scheduled(_controller, env, _ctx): Promise<void> {
    const r = await runCleanup(env);
    console.log(`relay: cleanup scanned=${r.scanned} expired=${r.expired}`);
  },
} satisfies ExportedHandler<Env>;

import type { Env } from './env.js';
import { HttpError } from './http.js';

/**
 * Public, read-only downloads of the desktop app: the update manifest (`pc/latest.json`) the app asks for and
 * the installers it points at. Anyone may read them, nobody can write through the Worker: a release is put in
 * the bucket with `wrangler r2 object put` (see `apps/pc/scripts/release-macos.sh`).
 */

/** One folder and one file name, plain characters only: no way out of the bucket's own keys. */
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const TYPES: Record<string, string> = {
  json: 'application/json; charset=utf-8',
  gz: 'application/gzip',
  dmg: 'application/x-apple-diskimage',
  zip: 'application/zip',
  exe: 'application/vnd.microsoft.portable-executable',
  msi: 'application/x-msi',
  sig: 'text/plain; charset=utf-8',
};

export async function downloadRelease(request: Request, env: Env, folder: string, name: string): Promise<Response> {
  if (!SEGMENT.test(folder) || !SEGMENT.test(name)) throw new HttpError(404, 'not_found', 'not found');
  const etag = request.headers.get('if-none-match');
  const object = await env.RELEASES_BUCKET.get(`${folder}/${name}`, etag ? { onlyIf: { etagDoesNotMatch: etag.replace(/^W\//, '').replace(/"/g, '') } } : {});
  if (!object) throw new HttpError(404, 'not_found', 'not found');

  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const headers = new Headers({
    'content-type': TYPES[ext] ?? 'application/octet-stream',
    etag: object.httpEtag,
    // the manifest changes with every release; an installer's name carries its version and never changes
    'cache-control': ext === 'json' ? 'public, max-age=60' : 'public, max-age=31536000, immutable',
  });
  // the condition did not hold: the caller already has this version
  if (!('body' in object)) return new Response(null, { status: 304, headers });
  headers.set('content-length', String(object.size));
  return new Response(object.body, { status: 200, headers });
}

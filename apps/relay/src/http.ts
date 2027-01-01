import type { Env } from './env.js';
import type { RelayClaims, RelayErrorBody, RelayErrorCode } from './protocol.js';
import { timingSafeEqualStrings, verifyRelayToken } from './token.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: RelayErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function json(status: number, body: unknown, headers?: HeadersInit): Response {
  const h = new Headers(headers);
  h.set('content-type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(body), { status, headers: h });
}

export function errorResponse(err: HttpError): Response {
  const body: RelayErrorBody = { error: err.code, message: err.message };
  const headers = err.status === 401 ? { 'www-authenticate': 'Bearer' } : undefined;
  return json(err.status, body, headers);
}

const CORS_BASE: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  // every request header a webview client sends must be listed, or the browser blocks the request at preflight
  'access-control-allow-headers': 'authorization, content-type, x-tarry-file-name, x-tarry-mime-type, x-tarry-target-devices, x-tarry-retain, range',
  'access-control-expose-headers': 'content-length, content-range, accept-ranges, etag, x-tarry-file-name, x-tarry-mime-type',
  'access-control-max-age': '86400',
};

/** Bearer-token auth (no cookies), so a wildcard origin is safe and lets Tauri/Expo/web clients call us. */
export function withCors(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS_BASE)) out.headers.set(k, v);
  return out;
}

export function preflight(): Response {
  return withCors(new Response(null, { status: 204 }));
}

function bearer(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? (match[1] as string) : null;
}

/** Verifies the relay token (HMAC-SHA256, constant time) and returns its claims. */
export async function requireUser(request: Request, env: Env): Promise<RelayClaims> {
  const token = bearer(request);
  if (!token || !env.RELAY_HMAC_SECRET) throw new HttpError(401, 'unauthorized', 'missing or invalid relay token');
  const result = await verifyRelayToken(token, env.RELAY_HMAC_SECRET);
  if (!result.ok) {
    throw new HttpError(401, 'unauthorized', result.reason === 'expired' ? 'relay token expired' : 'invalid relay token');
  }
  return result.claims;
}

/** Service-to-service auth: the Supabase service role key (used by the `delete-account` edge function). */
export async function requireService(request: Request, env: Env): Promise<void> {
  const token = bearer(request);
  const expected = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!token || !expected || !(await timingSafeEqualStrings(token, expected))) {
    throw new HttpError(401, 'unauthorized', 'service authorization required');
  }
}

/**
 * Streams the request body into R2, enforcing `maxBytes` twice: up front by Content-Length (so an
 * oversized upload is rejected before reading a byte) and while streaming by counting bytes.
 * R2 needs a known length for streamed bodies, hence Content-Length is mandatory.
 */
export async function streamRequestToR2(
  request: Request,
  bucket: R2Bucket,
  key: string,
  maxBytes: number,
  customMetadata: Record<string, string>,
  /** Refuse (409) to replace an object, and never delete one this request did not create. */
  onlyIfAbsent = false,
): Promise<R2Object> {
  const ct = request.headers.get('content-type') ?? '';
  if (/^multipart\//i.test(ct)) {
    throw new HttpError(415, 'unsupported_media_type', 'send the encrypted blob as a raw request body, not multipart');
  }
  const lengthHeader = request.headers.get('content-length');
  if (lengthHeader === null) throw new HttpError(411, 'length_required', 'Content-Length is required');
  if (!/^\d+$/.test(lengthHeader)) throw new HttpError(400, 'bad_request', 'invalid Content-Length');
  const length = Number(lengthHeader);
  if (length > maxBytes) throw new HttpError(413, 'payload_too_large', `payload exceeds ${maxBytes} bytes`);
  if (length === 0 || !request.body) throw new HttpError(400, 'bad_request', 'empty body');

  let received = 0;
  let overflow = false;
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > maxBytes || received > length) {
        overflow = true;
        throw new Error('payload exceeds limit');
      }
      controller.enqueue(chunk);
    },
  });
  const fixed = new FixedLengthStream(length);
  const abort = new AbortController();
  const piping = request.body.pipeThrough(counter).pipeTo(fixed.writable, { signal: abort.signal });
  const putting = bucket
    .put(key, fixed.readable, { customMetadata, ...(onlyIfAbsent ? { onlyIf: new Headers({ 'if-none-match': '*' }) } : {}) })
    .then((object) => {
      // A refused conditional put leaves the body unread, and the pipe would wait for a reader forever.
      if (!object) abort.abort();
      return object;
    });
  // Settle both sides so neither rejection is left unhandled when the other one fails first.
  const [put, pipe] = await Promise.allSettled([putting, piping]);
  if (put.status === 'fulfilled' && put.value && pipe.status === 'fulfilled' && put.value.size === length) {
    return put.value;
  }
  if (put.status === 'fulfilled' && !put.value) throw new HttpError(409, 'already_exists', 'the file is already stored');
  if (!onlyIfAbsent || put.status === 'fulfilled') await bucket.delete(key).catch(() => undefined);
  if (overflow) throw new HttpError(413, 'payload_too_large', `payload exceeds ${maxBytes} bytes`);
  throw new HttpError(400, 'bad_request', 'upload interrupted or body shorter than Content-Length');
}

/** Builds the response for an R2 object read, honouring a single `Range` request. */
export function objectResponse(obj: R2ObjectBody, request: Request, extra: Record<string, string>): Response {
  const headers = new Headers({
    'content-type': 'application/octet-stream',
    'accept-ranges': 'bytes',
    'cache-control': 'private, no-store',
    etag: obj.httpEtag,
    ...extra,
  });
  let status = 200;
  if (request.headers.has('range') && obj.range) {
    const r = obj.range as { offset?: number; length?: number; suffix?: number };
    let start: number;
    let end: number;
    if (r.suffix !== undefined) {
      start = Math.max(0, obj.size - r.suffix);
      end = obj.size - 1;
    } else {
      start = r.offset ?? 0;
      end = r.length !== undefined ? start + r.length - 1 : obj.size - 1;
    }
    status = 206;
    headers.set('content-range', `bytes ${start}-${end}/${obj.size}`);
    headers.set('content-length', String(end - start + 1));
  } else {
    headers.set('content-length', String(obj.size));
  }
  return new Response(obj.body, { status, headers });
}

export function cleanFileName(raw: string | null): string | null {
  if (!raw) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  // eslint-disable-next-line no-control-regex
  const cleaned = decoded.replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, 255);
  return cleaned.length > 0 ? cleaned : null;
}

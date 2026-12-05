import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { assertPublicUrl, BlockedUrlError, guardedLookup, publicOnly, type AddressPolicy } from './ssrf.js';

export interface SafeFetchOptions {
  timeoutMs?: number;
  /** Max decoded body bytes kept (the rest is dropped and `truncated` is set). */
  maxBytes?: number;
  maxRedirects?: number;
  accept?: string;
  /** Address policy; tests may loosen it. Default: public addresses only. */
  policy?: AddressPolicy;
  signal?: AbortSignal;
}

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  contentType: string;
  body: Buffer;
  truncated: boolean;
}

const UA = 'Mozilla/5.0 (compatible; TarryBot/1.0; +https://tarry.app)';

/**
 * GET a URL with SSRF protection: pre-flight DNS check on every hop, connect-time address check,
 * manual redirect handling (each hop re-validated), timeout and body-size cap.
 */
export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const policy = opts.policy ?? publicOnly;
  const maxRedirects = opts.maxRedirects ?? 5;
  const deadline = Date.now() + (opts.timeoutMs ?? 8000);
  let url = rawUrl;
  for (let hop = 0; ; hop++) {
    const u = await assertPublicUrl(url, { policy });
    const res = await requestOnce(u, { ...opts, policy, timeoutMs: Math.max(1, deadline - Date.now()) });
    if (res.status >= 300 && res.status < 400 && res.location) {
      if (hop >= maxRedirects) throw new Error('리디렉션이 너무 많아요');
      url = new URL(res.location, u).toString();
      continue;
    }
    return { finalUrl: u.toString(), status: res.status, contentType: res.contentType, body: res.body, truncated: res.truncated };
  }
}

interface OnceResult {
  status: number;
  location?: string;
  contentType: string;
  body: Buffer;
  truncated: boolean;
}

function requestOnce(u: URL, opts: Required<Pick<SafeFetchOptions, 'timeoutMs' | 'policy'>> & SafeFetchOptions): Promise<OnceResult> {
  const maxBytes = opts.maxBytes ?? 1_000_000;
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise<OnceResult>((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const req = mod.request(
      {
        protocol: u.protocol,
        hostname: u.hostname.replace(/^\[|\]$/g, ''),
        port: u.port || undefined,
        path: `${u.pathname}${u.search}`,
        method: 'GET',
        headers: {
          'user-agent': UA,
          accept: opts.accept ?? 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'accept-language': 'ko,en;q=0.8',
          'accept-encoding': 'identity',
        },
        lookup: guardedLookup(opts.policy) as never,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = typeof res.headers.location === 'string' ? res.headers.location : undefined;
        const contentType = String(res.headers['content-type'] ?? '');
        if (status >= 300 && status < 400 && location) {
          res.resume();
          return done(() => resolve({ status, location, contentType, body: Buffer.alloc(0), truncated: false }));
        }
        let source: Readable = res;
        const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
        if (enc === 'gzip' || enc === 'x-gzip') source = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') source = res.pipe(zlib.createInflate());
        else if (enc === 'br') source = res.pipe(zlib.createBrotliDecompress());
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        source.on('data', (c: Buffer) => {
          if (truncated) return;
          const room = maxBytes - size;
          if (c.length >= room) {
            chunks.push(c.subarray(0, room));
            size += room;
            truncated = true;
            res.destroy();
            source.destroy();
            done(() => resolve({ status, contentType, body: Buffer.concat(chunks), truncated }));
          } else {
            chunks.push(c);
            size += c.length;
          }
        });
        source.on('end', () => done(() => resolve({ status, contentType, body: Buffer.concat(chunks), truncated })));
        source.on('error', (e) => done(() => (truncated ? resolve({ status, contentType, body: Buffer.concat(chunks), truncated }) : reject(e))));
        res.on('error', (e) => done(() => (truncated ? undefined : reject(e))));
      },
    );
    const timer = setTimeout(() => {
      req.destroy(new Error('요청 시간이 초과됐어요'));
    }, opts.timeoutMs);
    const onAbort = () => req.destroy(new Error('aborted'));
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    req.on('error', (e) => done(() => reject(e instanceof BlockedUrlError ? e : e)));
    req.end();
  });
}

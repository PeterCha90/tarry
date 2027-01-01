// Fetches one page for a preview. Every hop is checked, and the socket goes to the address that was checked.
import { promises as dns } from 'node:dns';
import { checkedAddress, hostOf } from './ssrf.ts';

export interface PageResponse {
  status: number;
  location: string | null;
  contentType: string;
  body: Uint8Array;
}
/** Connects to `address`, never to a second lookup of the host name. */
export type PageRequest = (url: URL, address: string, opts: { maxBytes: number; signal: AbortSignal }) => Promise<PageResponse>;
export interface SafeFetchDeps {
  resolve(host: string): Promise<string[]>;
  request: PageRequest;
}

export const PREVIEW_TIMEOUT_MS = 5000;
export const PREVIEW_MAX_BYTES = 1_000_000;
export const PREVIEW_MAX_REDIRECTS = 5;

export class PreviewTimeoutError extends Error {
  override name = 'PreviewTimeoutError';
}

const isRedirect = (status: number) => [301, 302, 303, 307, 308].includes(status);
const isOk = (status: number) => status >= 200 && status < 300;
export const isHtml = (contentType: string) => /^\s*(text\/html|application\/xhtml\+xml)\s*(;|$)/i.test(contentType);

/** Throws BlockedUrlError, PreviewTimeoutError, or any other error for a page that could not be read. */
export async function fetchPage(start: URL, deps: SafeFetchDeps, timeoutMs = PREVIEW_TIMEOUT_MS): Promise<{ url: URL; page: PageResponse }> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // a race, because a DNS lookup cannot be aborted
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new PreviewTimeoutError());
      ctrl.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([follow(start, deps, ctrl.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function follow(start: URL, deps: SafeFetchDeps, signal: AbortSignal): Promise<{ url: URL; page: PageResponse }> {
  let url = start;
  for (let hop = 0; hop <= PREVIEW_MAX_REDIRECTS; hop++) {
    const address = await checkedAddress(url, deps.resolve);
    signal.throwIfAborted();
    const page = await deps.request(url, address, { maxBytes: PREVIEW_MAX_BYTES, signal });
    if (isOk(page.status)) return { url, page };
    if (!isRedirect(page.status) || !page.location) throw new Error(`status ${page.status}`);
    url = new URL(page.location, url);
  }
  throw new Error('too many redirects');
}

export async function resolveHost(host: string): Promise<string[]> {
  return (await dns.lookup(host, { all: true })).map((r) => r.address);
}

// --- HTTP/1.1 over a pinned socket -----------------------------------------------------------------------------
// The edge runtime has no `lookup` option on node:https, and fetch() would look the name up again. So the socket
// is opened by address, TLS is checked against the host name, and the small part of HTTP we need is read here.

export interface Wire {
  read(p: Uint8Array): Promise<number | null>;
  write(p: Uint8Array): Promise<number>;
  close(): void;
}
export interface Dialer {
  connect(address: string, port: number): Promise<Wire>;
  /** Takes over `wire` and verifies the certificate for `host`. */
  startTls(wire: Wire, host: string): Promise<Wire>;
}

const denoDialer: Dialer = {
  connect: (hostname, port) => Deno.connect({ hostname, port }),
  startTls: (wire, hostname) => Deno.startTls(wire as Deno.TcpConn, { hostname }),
};

const UA = 'Mozilla/5.0 (compatible; TarryBot/1.0; +https://tarry.app)';
const MAX_HEADER_BYTES = 64 * 1024;
const READ_SIZE = 16 * 1024;

/** Buffered reads. Header lines and chunk sizes share one budget so neither can grow without end. */
class WireReader {
  #buf = new Uint8Array(0);
  #lineBudget = MAX_HEADER_BYTES;
  constructor(private readonly wire: Wire) {}

  /** Next piece of data, at most `max` bytes. null at the end. */
  async take(max: number): Promise<Uint8Array<ArrayBuffer> | null> {
    if (this.#buf.length === 0 && !(await this.#fill())) return null;
    const out = this.#buf.slice(0, max);
    this.#buf = this.#buf.slice(out.length);
    return out;
  }

  async line(): Promise<string> {
    let from = 0;
    for (;;) {
      const end = this.#buf.indexOf(10, from);
      const used = end === -1 ? this.#buf.length : end + 1;
      if (used > this.#lineBudget) throw new Error('headers too long');
      if (end !== -1) {
        this.#lineBudget -= used;
        const line = new TextDecoder().decode(this.#buf.subarray(0, end)).replace(/\r$/, '');
        this.#buf = this.#buf.slice(used);
        return line;
      }
      from = this.#buf.length;
      if (!(await this.#fill())) throw new Error('connection closed early');
    }
  }

  async #fill(): Promise<boolean> {
    const p = new Uint8Array(READ_SIZE);
    let n: number | null;
    try {
      n = await this.wire.read(p);
    } catch (e) {
      // many servers close TLS without saying goodbye
      if (!(e instanceof Deno.errors.UnexpectedEof)) throw e;
      n = null;
    }
    if (n === null) return false;
    const next = new Uint8Array(this.#buf.length + n);
    next.set(this.#buf);
    next.set(p.subarray(0, n), this.#buf.length);
    this.#buf = next;
    return true;
  }
}

async function readHead(reader: WireReader): Promise<{ status: number; headers: Map<string, string> }> {
  for (;;) {
    const m = /^HTTP\/1\.[01] (\d{3})(?: |$)/.exec(await reader.line());
    if (!m) throw new Error('not HTTP');
    const headers = new Map<string, string>();
    for (let line = await reader.line(); line !== ''; line = await reader.line()) {
      const colon = line.indexOf(':');
      const name = line.slice(0, Math.max(colon, 0)).toLowerCase();
      if (name && !headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
    }
    const status = Number(m[1]);
    // 1xx answers come before the real one; the line budget bounds how many
    if (status >= 200) return { status, headers };
  }
}

/** Body as sent, without chunk framing. */
async function* rawBody(reader: WireReader, headers: Map<string, string>): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  if (/\bchunked\b/i.test(headers.get('transfer-encoding') ?? '')) {
    for (;;) {
      const size = /^([0-9a-f]{1,8})\s*(?:;|$)/i.exec(await reader.line());
      if (!size) throw new Error('bad chunk');
      let left = parseInt(size[1], 16);
      if (left === 0) return;
      while (left > 0) {
        const piece = await reader.take(left);
        if (!piece) return;
        left -= piece.length;
        yield piece;
      }
      await reader.line();
    }
  }
  const length = headers.get('content-length');
  let left = length && /^\d+$/.test(length) ? Number(length) : Infinity;
  while (left > 0) {
    const piece = await reader.take(Math.min(left, READ_SIZE));
    if (!piece) return;
    left -= piece.length;
    yield piece;
  }
}

/** At most `maxBytes`, counted on the wire and again after decompression. */
async function readBody(reader: WireReader, headers: Map<string, string>, maxBytes: number): Promise<Uint8Array> {
  let wireBytes = 0;
  const source = rawBody(reader, headers);
  let stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(c) {
      const { value, done } = await source.next();
      if (done || wireBytes >= maxBytes) return c.close();
      wireBytes += value.length;
      c.enqueue(value);
    },
  }, { highWaterMark: 0 });
  // we ask for identity, but some servers compress anyway
  const encoding = (headers.get('content-encoding') ?? 'identity').toLowerCase();
  if (encoding === 'gzip' || encoding === 'x-gzip') stream = stream.pipeThrough(new DecompressionStream('gzip'));
  else if (encoding === 'deflate') stream = stream.pipeThrough(new DecompressionStream('deflate'));
  else if (encoding !== 'identity' && encoding !== '') throw new Error('unknown encoding');

  const out = new Uint8Array(maxBytes);
  let size = 0;
  const body = stream.getReader();
  while (size < maxBytes) {
    const { value, done } = await body.read();
    if (done) break;
    const piece = value.subarray(0, maxBytes - size);
    out.set(piece, size);
    size += piece.length;
  }
  body.cancel().catch(() => {});
  return out.slice(0, size);
}

export function makePinnedRequest(dialer: Dialer = denoDialer): PageRequest {
  return async (url, address, { maxBytes, signal }) => {
    const secure = url.protocol === 'https:';
    let wire = await dialer.connect(address, secure ? 443 : 80);
    const close = () => {
      try {
        wire.close();
      } catch { /* already closed */ }
    };
    signal.addEventListener('abort', close);
    try {
      signal.throwIfAborted();
      if (secure) wire = await dialer.startTls(wire, hostOf(url));
      signal.throwIfAborted();
      const request = new TextEncoder().encode([
        `GET ${url.pathname}${url.search} HTTP/1.1`,
        `Host: ${url.host}`,
        `User-Agent: ${UA}`,
        'Accept: text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        'Accept-Language: ko,en;q=0.8',
        'Accept-Encoding: identity',
        'Connection: close',
        '\r\n',
      ].join('\r\n'));
      for (let sent = 0; sent < request.length;) sent += await wire.write(request.subarray(sent));

      const reader = new WireReader(wire);
      const { status, headers } = await readHead(reader);
      const contentType = headers.get('content-type') ?? '';
      const wanted = isOk(status) && isHtml(contentType);
      return {
        status,
        location: headers.get('location') ?? null,
        contentType,
        body: wanted ? await readBody(reader, headers, maxBytes) : new Uint8Array(0),
      };
    } finally {
      signal.removeEventListener('abort', close);
      close();
    }
  };
}

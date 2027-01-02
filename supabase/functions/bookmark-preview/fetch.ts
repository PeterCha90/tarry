// Fetches one page for a preview. Every hop is checked, and the socket goes to the address that was checked.
import { promises as dns } from 'node:dns';
import { checkedAddress, hostOf, MAX_URL_LENGTH } from './ssrf.ts';

export interface PageResponse {
  status: number;
  location: string | null;
  contentType: string;
  body: Uint8Array;
  /** Everything read from the connection: headers, framing and body. */
  bytesRead: number;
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
  let bytesLeft = PREVIEW_MAX_BYTES;
  for (let hop = 0; hop <= PREVIEW_MAX_REDIRECTS; hop++) {
    const address = await checkedAddress(url, deps.resolve);
    signal.throwIfAborted();
    const page = await deps.request(url, address, { maxBytes: bytesLeft, signal });
    bytesLeft -= page.bytesRead;
    if (isOk(page.status)) return { url, page };
    if (!isRedirect(page.status) || !page.location) throw new Error(`status ${page.status}`);
    url = new URL(page.location, url);
    if (url.href.length > MAX_URL_LENGTH) throw new Error('redirect address too long');
    if (bytesLeft <= 0) throw new Error('too much data');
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

export function makeDenoDialer(deno: Pick<typeof Deno, 'connect' | 'startTls'> = Deno): Dialer {
  return {
    connect: (hostname, port) => deno.connect({ hostname, port }),
    startTls: (wire, hostname) => deno.startTls(wire as Deno.TcpConn, { hostname }),
  };
}

/**
 * A connect cannot be aborted, so one to a silent address outlives our answer, by up to about two minutes.
 * At 30 calls a minute a single account stays just under this many.
 */
export const MAX_PENDING_CONNECTS = 64;

const UA = 'Mozilla/5.0 (compatible; TarryBot/1.0; +https://tarry.app)';
const MAX_HEADER_BYTES = 64 * 1024;
const MAX_CHUNK_LINE_BYTES = 1024;
const READ_SIZE = 16 * 1024;

/** Buffered reads, never more than `maxBytes` from the connection: past that it looks like the end. */
class WireReader {
  bytesRead = 0;
  #buf = new Uint8Array(0);
  #scratch = new Uint8Array(READ_SIZE);
  #headerBudget = MAX_HEADER_BYTES;
  constructor(private readonly wire: Wire, private readonly maxBytes: number) {}

  /** Next piece of data, at most `max` bytes. null at the end. */
  async take(max: number): Promise<Uint8Array<ArrayBuffer> | null> {
    if (this.#buf.length === 0 && !(await this.#fill())) return null;
    const out = this.#buf.slice(0, max);
    this.#buf = this.#buf.subarray(out.length);
    return out;
  }

  /** All header lines of a response share one budget, 1xx answers included. */
  async headerLine(): Promise<string> {
    const { line, used } = await this.#line(this.#headerBudget);
    this.#headerBudget -= used;
    return line;
  }

  /** Chunk framing is as long as the body makes it, so each line is limited and `maxBytes` bounds the sum. */
  async chunkLine(): Promise<string> {
    return (await this.#line(MAX_CHUNK_LINE_BYTES)).line;
  }

  async #line(max: number): Promise<{ line: string; used: number }> {
    let from = 0;
    for (;;) {
      const end = this.#buf.indexOf(10, from);
      const used = end === -1 ? this.#buf.length : end + 1;
      if (used > max) throw new Error('headers too long');
      if (end !== -1) {
        const line = new TextDecoder().decode(this.#buf.subarray(0, end)).replace(/\r$/, '');
        this.#buf = this.#buf.subarray(used);
        return { line, used };
      }
      from = this.#buf.length;
      if (!(await this.#fill())) throw new Error('connection closed early');
    }
  }

  async #fill(): Promise<boolean> {
    const room = Math.min(READ_SIZE, this.maxBytes - this.bytesRead);
    if (room <= 0) return false;
    let n: number | null;
    try {
      n = await this.wire.read(this.#scratch.subarray(0, room));
    } catch (e) {
      // many servers close TLS without saying goodbye
      if (!(e instanceof Deno.errors.UnexpectedEof)) throw e;
      n = null;
    }
    if (n === null) return false;
    this.bytesRead += n;
    const next = new Uint8Array(this.#buf.length + n);
    next.set(this.#buf);
    next.set(this.#scratch.subarray(0, n), this.#buf.length);
    this.#buf = next;
    return true;
  }
}

async function readHead(reader: WireReader): Promise<{ status: number; headers: Map<string, string> }> {
  for (;;) {
    const m = /^HTTP\/1\.[01] (\d{3})(?: |$)/.exec(await reader.headerLine());
    if (!m) throw new Error('not HTTP');
    const headers = new Map<string, string>();
    for (let line = await reader.headerLine(); line !== ''; line = await reader.headerLine()) {
      const colon = line.indexOf(':');
      const name = line.slice(0, Math.max(colon, 0)).toLowerCase();
      if (name && !headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
    }
    const status = Number(m[1]);
    // 1xx answers come before the real one; the header budget bounds how many
    if (status >= 200) return { status, headers };
  }
}

/** Body as sent, without chunk framing. */
async function* rawBody(reader: WireReader, headers: Map<string, string>): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  if (/\bchunked\b/i.test(headers.get('transfer-encoding') ?? '')) {
    for (;;) {
      const size = /^([0-9a-f]{1,8})\s*(?:;|$)/i.exec(await reader.chunkLine());
      if (!size) throw new Error('bad chunk');
      let left = parseInt(size[1], 16);
      if (left === 0) return;
      while (left > 0) {
        const piece = await reader.take(left);
        if (!piece) return;
        left -= piece.length;
        yield piece;
      }
      await reader.chunkLine();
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

/** At most `maxBytes` after decompression (the reader already limits the wire). Keeps what came before a break. */
async function readBody(reader: WireReader, headers: Map<string, string>, maxBytes: number): Promise<Uint8Array> {
  const source = rawBody(reader, headers);
  let stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(c) {
      const next = await source.next();
      if (next.done) return c.close();
      c.enqueue(next.value);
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
    const next = await body.read().catch((e) => {
      // a page that breaks off usually sent its <head> already; a cut gzip stream ends in an error too
      if (size === 0) throw e;
      return null;
    });
    if (!next || next.done) break;
    const piece = next.value.subarray(0, maxBytes - size);
    out.set(piece, size);
    size += piece.length;
  }
  body.cancel().catch(() => {});
  return out.slice(0, size);
}

export function makePinnedRequest(dialer: Dialer = makeDenoDialer()): PageRequest {
  let pending = 0;
  return async (url, address, { maxBytes, signal }) => {
    const secure = url.protocol === 'https:';
    if (pending >= MAX_PENDING_CONNECTS) throw new Error('too many pending connects');
    pending++;
    let wire = await dialer.connect(address, secure ? 443 : 80).finally(() => pending--);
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

      const reader = new WireReader(wire, maxBytes);
      const { status, headers } = await readHead(reader);
      const contentType = headers.get('content-type') ?? '';
      const wanted = isOk(status) && isHtml(contentType);
      const body = wanted ? await readBody(reader, headers, maxBytes) : new Uint8Array(0);
      // a break-off caused by our own deadline is not a page
      signal.throwIfAborted();
      return { status, location: headers.get('location') ?? null, contentType, body, bytesRead: reader.bytesRead };
    } finally {
      signal.removeEventListener('abort', close);
      close();
    }
  };
}

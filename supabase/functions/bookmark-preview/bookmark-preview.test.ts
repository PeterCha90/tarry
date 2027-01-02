import { assert, assertEquals, assertRejects, authAs, req, UID } from '../_shared/testing.ts';
import { HttpError } from '../_shared/http.ts';
import {
  type Dialer,
  makeDenoDialer,
  makePinnedRequest,
  MAX_PENDING_CONNECTS,
  type PageRequest,
  type PageResponse,
  PREVIEW_MAX_BYTES,
  PREVIEW_MAX_REDIRECTS,
  PREVIEW_TIMEOUT_MS,
  type Wire,
} from './fetch.ts';
import { createHandler, type PreviewDeps } from './handler.ts';
import { parseOg } from './og.ts';
import { isPublicAddress } from './ssrf.ts';

const PUBLIC = '93.184.216.34';
const ENDPOINT = 'http://x/bookmark-preview';
const enc = new TextEncoder();

const page = (html: string, over: Partial<PageResponse> = {}): PageResponse => ({
  status: 200,
  location: null,
  contentType: 'text/html; charset=utf-8',
  body: enc.encode(html),
  bytesRead: 0,
  ...over,
});
const redirectTo = (location: string, status = 302) => page('', { status, location });

interface SetupOptions extends Partial<PreviewDeps> {
  dns?: Record<string, string[]>;
  pages?: Record<string, PageResponse>;
}

function setup({ dns = {}, pages = {}, ...over }: SetupOptions = {}) {
  const requested: { url: string; address: string; maxBytes: number }[] = [];
  const resolved: string[] = [];
  const consumed: string[] = [];
  const handler = createHandler({
    authenticate: authAs(),
    consume: (id) => {
      consumed.push(id);
      return Promise.resolve(0);
    },
    resolve: (host) => {
      resolved.push(host);
      return Promise.resolve(dns[host] ?? [PUBLIC]);
    },
    request: (url, address, { maxBytes }) => {
      requested.push({ url: url.href, address, maxBytes });
      return Promise.resolve(pages[url.href] ?? page('<title>ok</title>'));
    },
    ...over,
  });
  const call = async (body: unknown) => {
    const res = await handler(req('POST', ENDPOINT, body));
    return { status: res.status, body: await res.json() };
  };
  return { handler, call, requested, resolved, consumed };
}

// --- addresses -------------------------------------------------------------------------------------------------

const BLOCKED = [
  'http://127.0.0.1/', 'http://localhost/', 'http://a.localhost/', 'http://10.0.0.1/', 'http://172.16.0.1/',
  'http://192.168.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://100.64.0.1/', 'http://0.0.0.0/',
  'http://2130706433/', 'http://0x7f000001/', 'http://0177.0.0.1/', 'http://127.1/',
  'http://[::1]/', 'http://[::]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://[fc00::1]/',
  'http://[fe80::1]/', 'http://[64:ff9b::7f00:1]/', 'http://[2002:7f00:1::]/',
  // beyond the brief
  'http://localhost./', 'http://LOCALHOST/', 'http://a.localhost./', 'http://127.0.0.1./', 'http://017700000001/',
  'http://0x7f.0.0.1/', 'http://224.0.0.1/', 'http://255.255.255.255/', 'http://[ff02::1]/', 'http://[fd00:ec2::254]/',
  'http://[2001:db8::1]/', 'http://[2001::1]/', 'http://100.100.100.200/', 'http://168.63.129.16/',
  'http://metadata.google.internal/', 'http://printer.local/', 'http://kong/', 'http://1②7.0.0.1/',
  'http://example.com:8080/', 'http://example.com:22/', 'https://example.com:80/',
  'http://user:pw@example.com/', 'http://user@example.com/',
];
for (const url of BLOCKED) {
  Deno.test(`refuses ${url}`, async () => {
    const { handler, requested, resolved } = setup();
    const res = await handler(req('POST', ENDPOINT, { url }));
    assertEquals(res.status, 400);
    assertEquals((await res.json()).error, 'blocked_url');
    assertEquals(requested.length, 0);
    assertEquals(resolved.length, 0);
  });
}

for (const url of ['ftp://example.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', '', '   ', 'example.com', 7, null, undefined, `https://example.com/${'a'.repeat(9000)}`]) {
  Deno.test(`invalid_url for ${String(url).slice(0, 40) || '(empty)'} (${typeof url})`, async () => {
    const { call, requested, consumed } = setup();
    const res = await call({ url });
    assertEquals([res.status, res.body.error], [400, 'invalid_url']);
    assertEquals([requested.length, consumed.length], [0, 0]);
  });
}

const INTERNAL_ANSWERS = [
  ['10.0.0.5'], [PUBLIC, '10.0.0.5'], ['10.0.0.5', PUBLIC], ['::1'], [PUBLIC, 'fd00::1'], ['::ffff:10.0.0.5'], ['::ffff:8.8.8.8'],
  ['fe80::1%eth0'], ['169.254.169.254'], ['not-an-address'],
];
for (const answer of INTERNAL_ANSWERS) {
  Deno.test(`refuses a public name that resolves to ${answer.join(' + ')}`, async () => {
    const { call, requested } = setup({ dns: { 'rebind.example.com': answer } });
    const res = await call({ url: 'https://rebind.example.com/' });
    assertEquals([res.status, res.body.error], [400, 'blocked_url']);
    assertEquals(requested.length, 0);
  });
}

Deno.test('public addresses pass, range edges do not leak', () => {
  for (const ip of ['8.8.8.8', '172.15.255.255', '172.32.0.1', '100.63.255.255', '100.128.0.1', '2606:4700:10::1', '2001:4860:4860::8888']) {
    assert(isPublicAddress(ip), ip);
  }
  for (const ip of ['172.31.255.255', '100.127.255.255', '198.19.0.1', '240.0.0.1', '3fff::1', '::8.8.8.8', '64:ff9b:1::1']) {
    assert(!isPublicAddress(ip), ip);
  }
});

// --- connecting and redirects ----------------------------------------------------------------------------------

Deno.test('connects to the checked address after a single lookup', async () => {
  let lookups = 0;
  const { call, requested } = setup({
    // a rebinding name: public for the check, internal for anyone who looks again
    resolve: () => Promise.resolve(lookups++ === 0 ? [PUBLIC] : ['127.0.0.1']),
  });
  assertEquals((await call({ url: 'https://example.com/' })).status, 200);
  assertEquals(lookups, 1);
  assertEquals(requested[0].address, '93.184.216.34');
  assertEquals(requested[0].maxBytes, 1_000_000);
});

Deno.test('prefers IPv4 and uses a literal address as is', async () => {
  const { call, requested, resolved } = setup({ dns: { 'example.com': ['2606:4700:10::1', PUBLIC] } });
  await call({ url: 'https://example.com/' });
  await call({ url: 'http://[2606:4700:10::1]/' });
  assertEquals(requested.map((r) => r.address), [PUBLIC, '2606:4700:10::1']);
  assertEquals(resolved, ['example.com']);
});

for (
  const target of [
    'http://127.0.0.1/', 'http://[::1]/', 'https://inside.example.com/', '//localhost/', 'http://2130706433/',
    'https://example.com:8443/', 'http://u:p@example.com/', 'file:///etc/passwd',
  ]
) {
  Deno.test(`refuses a redirect to ${target}`, async () => {
    const { call, requested } = setup({
      dns: { 'inside.example.com': ['10.0.0.5'] },
      pages: { 'https://example.com/': redirectTo(target) },
    });
    const res = await call({ url: 'https://example.com/' });
    assertEquals([res.status, res.body.error], [400, 'blocked_url']);
    assertEquals(requested.length, 1);
  });
}

Deno.test('checks again when a redirect returns to the same name', async () => {
  const answers = [[PUBLIC], ['127.0.0.1']];
  const { call, requested } = setup({
    resolve: () => Promise.resolve(answers.shift()!),
    pages: { 'https://example.com/': redirectTo('/next') },
  });
  assertEquals((await call({ url: 'https://example.com/' })).body.error, 'blocked_url');
  assertEquals(requested.length, 1);
});

const chain = (length: number) =>
  Object.fromEntries(Array.from({ length }, (_, i) => [`https://example.com/${i}`, redirectTo(`/${i + 1}`)]));

Deno.test('follows five redirects and reports the final address', async () => {
  const { call } = setup({ pages: chain(PREVIEW_MAX_REDIRECTS) });
  const res = await call({ url: 'https://example.com/0' });
  assertEquals(res.body, { url: 'https://example.com/5', title: 'ok', description: null, thumbnail: null, reason: null });
});

Deno.test('gives up on the sixth redirect', async () => {
  const { call, requested } = setup({ pages: chain(6) });
  const res = await call({ url: 'https://example.com/0' });
  assertEquals([res.status, res.body.reason, res.body.title], [200, 'fetch_failed', null]);
  assertEquals(requested.length, 6);
});

// --- time ------------------------------------------------------------------------------------------------------

Deno.test('limits are the agreed ones', () => {
  assertEquals([PREVIEW_TIMEOUT_MS, PREVIEW_MAX_BYTES], [5000, 1_000_000]);
});

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new Error('aborted'));
    });
  });

Deno.test('a page that never answers ends as a timeout and is aborted', async () => {
  let aborted = false;
  const { call } = setup({
    timeoutMs: 20,
    request: (_u, _a, { signal }) => new Promise(() => signal.addEventListener('abort', () => aborted = true)),
  });
  const res = await call({ url: 'https://example.com/a' });
  assertEquals(res, {
    status: 200,
    body: { url: 'https://example.com/a', title: null, description: null, thumbnail: null, reason: 'timeout' },
  });
  assert(aborted);
});

Deno.test('a lookup that never answers ends as a timeout', async () => {
  const { call, requested } = setup({ timeoutMs: 20, resolve: () => new Promise(() => {}) });
  assertEquals((await call({ url: 'https://example.com/' })).body.reason, 'timeout');
  assertEquals(requested.length, 0);
});

Deno.test('time is counted across redirects', async () => {
  let n = 0;
  const { call } = setup({
    timeoutMs: 60,
    request: async (_u, _a, { signal }) => {
      await sleep(25, signal);
      return n++ < 4 ? redirectTo(`/${n}`) : page('<title>late</title>');
    },
  });
  const res = await call({ url: 'https://example.com/' });
  assertEquals([res.body.reason, res.body.title], ['timeout', null]);
});

// --- results ---------------------------------------------------------------------------------------------------

Deno.test('returns title, description and an absolute image', async () => {
  const html = `<html><head><meta property="og:title" content="제목"><meta property="og:description" content="설명">
    <meta property="og:image" content="/a.png"></head></html>`;
  const { call } = setup({ pages: { 'https://example.com/p': page(html) } });
  const res = await call({ url: 'https://example.com/p' });
  assertEquals(res.body, { url: 'https://example.com/p', title: '제목', description: '설명', thumbnail: 'https://example.com/a.png', reason: null });
});

Deno.test('a dead page is fetch_failed and leaks nothing, in the answer or the log', async () => {
  const lines: string[] = [];
  const original = { warn: console.warn, error: console.error, log: console.log };
  console.warn = console.error = console.log = (...a: unknown[]) => void lines.push(a.map(String).join(' '));
  try {
    const { call } = setup({ request: () => Promise.reject(new Error('ECONNREFUSED 93.184.216.34 secret-detail')) });
    const res = await call({ url: 'https://example.com/a?token=s3cret' });
    assertEquals([res.status, res.body.reason], [200, 'fetch_failed']);
    assert(!JSON.stringify(res.body).includes('secret-detail'));
  } finally {
    Object.assign(console, original);
  }
  assertEquals(lines.length, 1);
  assert(!/s3cret|example\.com|secret-detail/.test(lines.join()), lines.join());
});

Deno.test('unknown name, no addresses and HTTP errors are fetch_failed', async () => {
  const failing = [
    setup({ resolve: () => Promise.reject(new Error('ENOTFOUND')) }),
    setup({ resolve: () => Promise.resolve([]) }),
    setup({ pages: { 'https://example.com/': page('<title>Not Found</title>', { status: 404 }) } }),
    setup({ pages: { 'https://example.com/': page('<title>x</title>', { status: 500 }) } }),
  ];
  for (const { call } of failing) {
    const res = await call({ url: 'https://example.com/' });
    assertEquals([res.status, res.body.reason, res.body.title], [200, 'fetch_failed', null]);
  }
});

Deno.test('only HTML is parsed', async () => {
  for (const contentType of ['application/json', 'text/plain', 'image/svg+xml', 'text/html-evil', '']) {
    const { call } = setup({ pages: { 'https://example.com/': page('<title>no</title>', { contentType }) } });
    const res = await call({ url: 'https://example.com/' });
    assertEquals([res.status, res.body.title, res.body.reason], [200, null, null], contentType);
  }
});

Deno.test('og: entities once, fallbacks, hostile values', () => {
  const at = (html: string) => parseOg(enc.encode(html), 'text/html', 'https://example.com/d/');
  assertEquals(at('<title>\n A &amp;lt; B\u0000 </title><meta name=description content=plain>'), { title: 'A &lt; B', description: 'plain', thumbnail: null });
  assertEquals(at('<title>&constructor; &#xD83D;</title>').title, '&constructor; &#xD83D;');
  assertEquals(at(`<title>${'😀'.repeat(400)}</title>`).title, '😀'.repeat(300));
  for (const image of ['javascript:alert(1)', 'data:image/png;base64,x', 'http://192.168.0.1/reboot', 'http://localhost/a.png']) {
    assertEquals(at(`<meta property="og:image" content="${image}">`).thumbnail, null, image);
  }
  const euckr = new Uint8Array([...enc.encode('<meta charset="euc-kr"><title>'), 0xc7, 0xd1, 0xb1, 0xdb, ...enc.encode('</title>')]);
  assertEquals(parseOg(euckr, 'text/html', 'https://example.com/').title, '한글');
});

Deno.test('hostile markup is parsed in linear time', () => {
  for (const unit of ['<meta', '<title>', '<', '<meta a', '</head', '&#', '<meta content="', "<meta content='"]) {
    const started = performance.now();
    parseOg(enc.encode(unit.repeat(Math.floor(1_000_000 / unit.length)) + '</head>'), 'text/html', 'https://example.com/');
    parseOg(enc.encode(`<meta ${unit.repeat(Math.floor(900_000 / unit.length))}></head>`), 'text/html', 'https://example.com/');
    assert(performance.now() - started < 1500, `${unit} took ${performance.now() - started} ms`);
  }
  const started = performance.now();
  parseOg(enc.encode(`<meta ${'a'.repeat(900_000)}></head>`), 'text/html', 'https://example.com/');
  parseOg(enc.encode(`<meta a${' '.repeat(900_000)}></head>`), 'text/html', 'https://example.com/');
  assert(performance.now() - started < 1500);
});

// --- caller ----------------------------------------------------------------------------------------------------

Deno.test('over the rate: 429 with the wait, no lookup, no page request', async () => {
  const { call, requested, resolved } = setup({ consume: () => Promise.resolve(17) });
  const res = await call({ url: 'https://example.com/' });
  assertEquals([res.status, res.body.error, res.body.retry_after_seconds], [429, 'rate_limited', 17]);
  assertEquals([requested.length, resolved.length], [0, 0]);
});

Deno.test('a failing rate check refuses instead of letting the call through', async () => {
  const { call, requested } = setup({ consume: () => Promise.reject(new HttpError(500, 'rate_check_failed')) });
  assertEquals((await call({ url: 'https://example.com/' })).status, 500);
  assertEquals(requested.length, 0);
});

Deno.test('counts against the signed-in user, not a value in the body', async () => {
  const { call, consumed } = setup();
  await call({ url: 'https://example.com/', user_id: 'someone-else', userId: 'someone-else' });
  assertEquals(consumed, [UID]);
});

Deno.test('needs a signed-in caller and POST', async () => {
  const { call, consumed, requested } = setup({ authenticate: () => Promise.reject(new HttpError(401, 'unauthorized')) });
  assertEquals((await call({ url: 'https://example.com/' })).status, 401);
  assertEquals([consumed.length, requested.length], [0, 0]);
  assertEquals((await setup().handler(req('GET', ENDPOINT))).status, 405);
});

// --- the HTTP client on a pinned socket ------------------------------------------------------------------------

/** In-memory server side of a connection: hands out `chunks`, then ends (or hangs). */
function fakeDialer(chunks: Iterable<Uint8Array | string>, { hang = false, tlsError = null as Error | null, endError = null as Error | null } = {}) {
  const seen = { connects: [] as [string, number][], tls: [] as string[], sent: '', bytesRead: 0, closed: 0 };
  const it = chunks[Symbol.iterator]();
  let rest = new Uint8Array(0);
  let wake = () => {};
  const wire: Wire = {
    async read(p) {
      if (rest.length === 0) {
        const next = it.next();
        if (next.done) {
          if (endError) throw endError;
          if (!hang) return null;
          await new Promise<void>((r) => wake = r);
          throw new Error('closed');
        }
        rest = new Uint8Array(typeof next.value === 'string' ? enc.encode(next.value) : next.value);
      }
      const n = Math.min(p.length, rest.length);
      p.set(rest.subarray(0, n));
      rest = rest.slice(n);
      seen.bytesRead += n;
      return n;
    },
    write(p) {
      const n = Math.min(p.length, 50); // short writes are allowed by the contract
      seen.sent += new TextDecoder().decode(p.subarray(0, n));
      return Promise.resolve(n);
    },
    close() {
      seen.closed++;
      wake();
    },
  };
  const dialer: Dialer = {
    connect: (address, port) => {
      seen.connects.push([address, port]);
      return Promise.resolve(wire);
    },
    startTls: (w, host) => {
      seen.tls.push(host);
      return tlsError ? Promise.reject(tlsError) : Promise.resolve(w);
    },
  };
  return { seen, dialer, request: makePinnedRequest(dialer) };
}
const get = (request: PageRequest, url = 'https://example.com/a?b=1#frag', signal = new AbortController().signal, maxBytes = PREVIEW_MAX_BYTES) =>
  request(new URL(url), PUBLIC, { maxBytes, signal });
const HEAD = 'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n';
const text = (p: PageResponse) => new TextDecoder().decode(p.body);

Deno.test('pinned: dials the address, proves the certificate for the host name', async () => {
  const { seen, request } = fakeDialer([HEAD + '\r\n', '<title>', 'x</title>']);
  const res = await get(request);
  assertEquals(seen.connects, [[PUBLIC, 443]]);
  assertEquals(seen.tls, ['example.com']);
  assert(seen.sent.startsWith('GET /a?b=1 HTTP/1.1\r\nHost: example.com\r\n'), seen.sent);
  assert(seen.sent.endsWith('\r\n\r\n'));
  assertEquals([res.status, res.contentType, text(res)], [200, 'text/html', '<title>x</title>']);
  assert(seen.closed > 0);
});

Deno.test('pinned: plain http uses port 80 and no TLS; a TLS failure closes the socket', async () => {
  const plain = fakeDialer([HEAD + '\r\nhi']);
  await get(plain.request, 'http://example.com/');
  assertEquals([plain.seen.connects, plain.seen.tls], [[[PUBLIC, 80]], []]);
  const bad = fakeDialer([], { tlsError: new Error('NotValidForName') });
  await assertRejects(() => get(bad.request), Error, 'NotValidForName');
  assertEquals([bad.seen.sent, bad.seen.closed > 0], ['', true]);
});

Deno.test('pinned: stops reading at the cap whatever Content-Length says, and keeps what came before', async () => {
  function* endless() {
    yield HEAD + 'Content-Length: 10\r\nTransfer-Encoding: chunked\r\n\r\n';
    const block = enc.encode(`<meta property="og:title" content="앞">${' '.repeat(20_000)}`);
    while (true) {
      yield block.length.toString(16) + '\r\n';
      yield block;
      yield '\r\n';
    }
  }
  const { seen, request } = fakeDialer(endless());
  const { call } = setup({ request });
  const res = await call({ url: 'https://example.com/' });
  assertEquals([res.body.title, res.body.reason], ['앞', null]);
  assertEquals(seen.bytesRead, 1_000_000);
  const direct = await get(fakeDialer(endless()).request);
  assertEquals(direct.bytesRead, 1_000_000);
  assert(direct.body.length > 990_000 && direct.body.length < 1_000_000, String(direct.body.length));
});

Deno.test('pinned: a small gzip body cannot expand past the cap', async () => {
  const zeros = new Blob([new Uint8Array(20_000_000)]).stream().pipeThrough(new CompressionStream('gzip'));
  const gz = new Uint8Array(await new Response(zeros).arrayBuffer());
  const { request } = fakeDialer([HEAD + `Content-Encoding: gzip\r\nContent-Length: ${gz.length}\r\n\r\n`, gz]);
  assertEquals((await get(request)).body.length, 1_000_000);
});

Deno.test('pinned: chunked, gzip and Content-Length bodies', async () => {
  const chunked = fakeDialer([HEAD + 'Transfer-Encoding: chunked\r\n\r\n3;x=y\r\nabc\r', '\n2\r\nde\r\n0\r\n\r\n']);
  assertEquals(text(await get(chunked.request)), 'abcde');
  const sized = fakeDialer([HEAD + 'Content-Length: 3\r\n\r\nabcIGNORED'], { hang: true });
  assertEquals(text(await get(sized.request)), 'abc');
  const gz = new Uint8Array(await new Response(new Blob(['hello']).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  const zipped = fakeDialer([HEAD + 'Content-Encoding: gzip\r\n\r\n', gz]);
  assertEquals(text(await get(zipped.request)), 'hello');
});

Deno.test('pinned: bodies of redirects, errors and other types are never read', async () => {
  for (
    const head of [
      'HTTP/1.1 302 Found\r\nLocation: /한글\r\nContent-Type: text/html\r\n\r\n',
      'HTTP/1.1 404 Not Found\r\nContent-Type: text/html\r\n\r\n',
      'HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\n\r\n',
    ]
  ) {
    const { request, seen } = fakeDialer([head], { hang: true });
    const res = await get(request);
    assertEquals(res.body.length, 0);
    if (res.status === 302) assertEquals(res.location, '/한글');
    assert(seen.closed > 0);
  }
});

Deno.test('pinned: refuses garbage, endless headers and unknown encodings', async () => {
  function* headers() {
    yield HEAD;
    while (true) yield `X-A: ${'a'.repeat(1000)}\r\n`;
  }
  function* oneLine() {
    while (true) yield 'a'.repeat(1000);
  }
  for (const chunks of [['SSH-2.0-OpenSSH\r\n\r\n'], [HEAD], [], headers(), oneLine(), [HEAD + 'Content-Encoding: br\r\n\r\nxx'], [HEAD + 'Transfer-Encoding: chunked\r\n\r\nzz\r\n']]) {
    const { request, seen } = fakeDialer(chunks);
    await assertRejects(() => get(request));
    assert(seen.bytesRead < 100_000);
    assert(seen.closed > 0);
  }
});

Deno.test('pinned: a body that stalls is a timeout and closes the socket', async () => {
  const { request, seen } = fakeDialer([HEAD + '\r\n<title>part</title>'], { hang: true });
  const { call } = setup({ request, timeoutMs: 20 });
  const res = await call({ url: 'https://example.com/' });
  assertEquals([res.status, res.body.reason, res.body.title], [200, 'timeout', null]);
  assert(seen.closed > 0);
});

Deno.test('pinned: a connection that opens after the deadline is closed unused', async () => {
  const { seen, request } = fakeDialer([HEAD + '\r\n']);
  const ctrl = new AbortController();
  ctrl.abort();
  await assertRejects(() => get(request, undefined, ctrl.signal));
  assertEquals([seen.sent, seen.closed > 0], ['', true]);
});

// --- hardening after the security review -----------------------------------------------------------------------

const gzip = async (data: string) =>
  new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
const noise = (n: number) => Array.from({ length: n }, (_, i) => ((i * 2654435761) >>> 0).toString(36)).join('');

Deno.test('pinned: a 900 KB page in 60-byte chunks is read whole', async () => {
  const chunk = '3c\r\n' + 'a'.repeat(60) + '\r\n';
  const { request } = fakeDialer([HEAD + 'Transfer-Encoding: chunked\r\n\r\n', chunk.repeat(15_000), '0\r\n\r\n']);
  assertEquals((await get(request)).body.length, 900_000);
});

Deno.test('pinned: chunk framing stays bounded', async () => {
  const long = fakeDialer([HEAD + 'Transfer-Encoding: chunked\r\n\r\n', '1;' + 'x'.repeat(5000) + '\r\na\r\n'], { hang: true });
  await assertRejects(() => get(long.request));
  function* oneByte() {
    yield HEAD + 'Transfer-Encoding: chunked\r\n\r\n';
    while (true) yield '1\r\na\r\n'.repeat(1000);
  }
  const tiny = fakeDialer(oneByte());
  const res = await get(tiny.request);
  assertEquals(tiny.seen.bytesRead, 1_000_000);
  assert(res.body.length > 160_000);
});

Deno.test('pinned: a reset after the title keeps the title', async () => {
  const reset = new Deno.errors.ConnectionReset('reset');
  const html = '<title>kept</title>';
  for (const framing of ['\r\n' + html, 'Content-Length: 5000\r\n\r\n' + html, `Transfer-Encoding: chunked\r\n\r\nfff\r\n${html}`]) {
    const { request } = fakeDialer([HEAD + framing], { endError: reset });
    const res = await setup({ request }).call({ url: 'https://example.com/' });
    assertEquals([res.body.title, res.body.reason], ['kept', null], framing);
  }
  const nothing = fakeDialer([HEAD + '\r\n'], { endError: reset });
  assertEquals((await setup({ request: nothing.request }).call({ url: 'https://example.com/' })).body.reason, 'fetch_failed');
});

Deno.test('pinned: our own deadline is not a page that broke off', async () => {
  const { request } = fakeDialer([HEAD + '\r\n<title>part</title>'], { hang: true });
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 20);
  await assertRejects(() => get(request, undefined, ctrl.signal));
});

Deno.test('pinned: a truncated gzip body keeps what was decoded', async () => {
  const gz = await gzip('<title>kept</title>' + noise(20_000));
  for (const endError of [null, new Deno.errors.ConnectionReset('reset')]) {
    const { request } = fakeDialer([HEAD + 'Content-Encoding: gzip\r\n\r\n', gz.slice(0, gz.length >> 1)], { endError });
    const res = await setup({ request }).call({ url: 'https://example.com/' });
    assertEquals([res.body.title, res.body.reason], ['kept', null]);
  }
  const broken = fakeDialer([HEAD + 'Content-Encoding: gzip\r\n\r\nnot gzip']);
  await assertRejects(() => get(broken.request));
});

Deno.test('the address limit holds for the input, every redirect, the final address and the image', async () => {
  const long = 'a'.repeat(8192);
  const { call, requested } = setup({ pages: { 'https://example.com/': redirectTo(`/${long}`) } });
  const res = await call({ url: 'https://example.com/' });
  assertEquals([res.body.url, res.body.reason, requested.length], ['https://example.com/', 'fetch_failed', 1]);
  // short as typed, long once percent-encoded
  assertEquals((await call({ url: `https://example.com/${'가'.repeat(2000)}` })).body.error, 'invalid_url');
  const image = (path: string) => parseOg(enc.encode(`<meta property="og:image" content="/${path}">`), 'text/html', 'https://example.com/').thumbnail;
  assertEquals(image(long), null);
  assertEquals(image('가'.repeat(2000)), null);
  assertEquals(image('a'.repeat(8000))?.length, 8020);
});

Deno.test('og: controls, bidi and zero-width characters never reach the text', () => {
  const at = (s: string) => parseOg(enc.encode(`<title>${s}</title><meta name="description" content="${s}">`), 'text/html', 'https://example.com/');
  const hidden = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2060, 0xfeff, 0x061c];
  for (const code of hidden) {
    for (const form of [`&#x${code.toString(16)};`, String.fromCodePoint(code)]) {
      assertEquals(at(`ab${form}cd`), { title: 'abcd', description: 'abcd', thumbnail: null }, code.toString(16));
    }
  }
  for (const code of [0x01, 0x1b, 0x7f, 0x80, 0x85, 0x9f]) {
    assertEquals(at(`ab &#x${code.toString(16)}; cd`).title, 'ab cd', code.toString(16));
  }
  assertEquals(at('&#x202e;&#x85;').title, null);
});

Deno.test('one byte cap covers all hops, headers included', async () => {
  const filler = `X-A: ${'a'.repeat(1000)}\r\n`.repeat(60);
  function* body() {
    yield HEAD + filler + '\r\n<title>end</title>';
    while (true) yield ' '.repeat(10_000);
  }
  const hops = [0, 1, 2, 3, 4].map((i) => fakeDialer([`HTTP/1.1 302 Found\r\nLocation: /${i}\r\n${filler}\r\n`]));
  hops.push(fakeDialer(body()));
  let n = 0;
  const res = await setup({ request: (...a) => hops[n++].request(...a) }).call({ url: 'https://example.com/' });
  assertEquals([n, res.body.title, res.body.reason], [6, 'end', null]);
  assertEquals(hops.reduce((sum, h) => sum + h.seen.bytesRead, 0), 1_000_000);
});

Deno.test('a used-up byte cap stops before the next connection', async () => {
  const { call, requested } = setup({ pages: { 'https://example.com/': { ...redirectTo('/next'), bytesRead: 1_000_000 } } });
  assertEquals((await call({ url: 'https://example.com/' })).body.reason, 'fetch_failed');
  assertEquals(requested.length, 1);
});

Deno.test('connects that never finish are capped, and the place is given back when they end', async () => {
  const waiting: ((e: Error) => void)[] = [];
  const request = makePinnedRequest({
    connect: () => new Promise((_, reject) => waiting.push(reject)),
    startTls: (w) => Promise.resolve(w),
  });
  const { call } = setup({ request, timeoutMs: 20 });
  const reason = async () => (await call({ url: 'https://example.com/' })).body.reason;
  const all = await Promise.all(Array.from({ length: MAX_PENDING_CONNECTS }, reason));
  assert(all.every((r) => r === 'timeout'));
  assertEquals([await reason(), waiting.length], ['fetch_failed', MAX_PENDING_CONNECTS]);
  waiting[0](new Error('ETIMEDOUT'));
  await new Promise((r) => setTimeout(r, 0));
  assertEquals([await reason(), waiting.length], ['timeout', MAX_PENDING_CONNECTS + 1]);
});

Deno.test('the real dialer gives Deno the address to connect to and the host name to verify', async () => {
  const wire = fakeDialer([HEAD + '\r\n<title>x</title>']);
  const conn = await wire.dialer.connect('', 0);
  const calls: unknown[] = [];
  const dialer = makeDenoDialer({
    connect: (o: unknown) => (calls.push(['connect', o]), Promise.resolve(conn)),
    startTls: (c: unknown, o: unknown) => (calls.push(['startTls', c === conn, o]), Promise.resolve(conn)),
  } as unknown as typeof Deno);
  await get(makePinnedRequest(dialer), 'https://Example.com./a');
  assertEquals(calls, [
    ['connect', { hostname: PUBLIC, port: 443 }],
    ['startTls', true, { hostname: 'example.com' }],
  ]);
});

Deno.test('CR and LF in an address cannot add request lines', async () => {
  for (const url of ['https://example.com/a\r\nX-Evil: 1\r\n\r\nGET /b', 'https://example.com/?q=%0d%0aX-Evil:%201', 'https://exam\r\nple.com/#\r\nX-Evil: 1']) {
    const { request, seen } = fakeDialer([HEAD + '\r\n']);
    await setup({ request }).call({ url });
    assertEquals(seen.sent.split('\r\n').length, 9, seen.sent);
    assert(!/^X-Evil/m.test(seen.sent), seen.sent);
    assert(seen.sent.includes('\r\nHost: example.com\r\n'), seen.sent);
  }
  const hop = fakeDialer(['HTTP/1.1 302 Found\r\nLocation: /a\rX-Evil: 1\r\n\r\n']);
  const next = fakeDialer([HEAD + '\r\n']);
  let n = 0;
  await setup({ request: (...a) => [hop, next][n++].request(...a) }).call({ url: 'https://example.com/' });
  assertEquals(next.seen.sent.split('\r\n')[0], 'GET /aX-Evil:%201 HTTP/1.1');
});

Deno.test('pinned: 1xx answers are skipped, but not for ever', async () => {
  const early = 'HTTP/1.1 103 Early Hints\r\nContent-Type: video/mp4\r\nLocation: http://127.0.0.1/\r\n\r\n';
  const { request } = fakeDialer(['HTTP/1.1 100 Continue\r\n\r\n' + early + HEAD + '\r\nhi']);
  const res = await get(request);
  assertEquals([res.status, res.location, res.contentType, text(res)], [200, null, 'text/html', 'hi']);
  function* forever() {
    while (true) yield early;
  }
  const endless = fakeDialer(forever());
  await assertRejects(() => get(endless.request), Error, 'headers too long');
  assert(endless.seen.bytesRead < 100_000);
});

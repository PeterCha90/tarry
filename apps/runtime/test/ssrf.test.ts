import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { safeFetch } from '../src/net/fetch.js';
import { extractUrls, fetchOgMetadata, isLinkDrop, parseOgMetadata } from '../src/net/og.js';
import { assertPublicUrl, BlockedUrlError, checkUrlSyntax, guardedLookup, isPrivateAddress } from '../src/net/ssrf.js';

describe('isPrivateAddress', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254', // cloud metadata
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::1', // 6to4 wrapping 127.0.0.1
    '2001:db8::1',
    'not-an-ip',
  ])('blocks %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '100.63.255.255', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('allows %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('checkUrlSyntax', () => {
  it.each([
    'file:///etc/passwd',
    'ftp://example.com/x',
    'gopher://example.com',
    'http://localhost/admin',
    'http://LOCALHOST./admin',
    'http://foo.localhost/',
    'http://printer.local/',
    'http://metadata.internal/',
    'http://127.0.0.1:8080/',
    'http://0x7f.0.0.1/', // normalised by WHATWG URL
    'http://2130706433/', // decimal form of 127.0.0.1
    'http://017700000001/', // octal
    'http://[::1]/',
    'http://[::ffff:169.254.169.254]/latest/meta-data',
    'http://169.254.169.254/latest/meta-data',
    'https://user:pass@example.com/',
    'not a url',
  ])('rejects %s', (u) => {
    expect(() => checkUrlSyntax(u)).toThrow(BlockedUrlError);
  });

  it('accepts public http(s) urls', () => {
    expect(checkUrlSyntax('https://react.dev/learn').hostname).toBe('react.dev');
    expect(checkUrlSyntax('http://8.8.8.8/').hostname).toBe('8.8.8.8');
  });
});

describe('assertPublicUrl (DNS)', () => {
  it('blocks hosts resolving to private addresses (incl. mixed answers / rebinding)', async () => {
    await expect(assertPublicUrl('https://evil.example/', { resolve: async () => ['127.0.0.1'] })).rejects.toThrow(BlockedUrlError);
    await expect(assertPublicUrl('https://evil.example/', { resolve: async () => ['93.184.216.34', '10.0.0.5'] })).rejects.toThrow(BlockedUrlError);
    await expect(assertPublicUrl('https://evil.example/', { resolve: async () => ['::1'] })).rejects.toThrow(BlockedUrlError);
  });
  it('fails closed when resolution fails or is empty', async () => {
    await expect(assertPublicUrl('https://nx.example/', { resolve: async () => Promise.reject(new Error('ENOTFOUND')) })).rejects.toThrow(BlockedUrlError);
    await expect(assertPublicUrl('https://nx.example/', { resolve: async () => [] })).rejects.toThrow(BlockedUrlError);
  });
  it('allows public resolutions', async () => {
    const u = await assertPublicUrl('https://ok.example/p?q=1', { resolve: async () => ['93.184.216.34'] });
    expect(u.pathname).toBe('/p');
  });
});

describe('guardedLookup (connect-time check)', () => {
  it('refuses to connect to localhost by name', async () => {
    const lookup = guardedLookup();
    await expect(
      new Promise((resolve, reject) => lookup('localhost', {}, (err, addr) => (err ? reject(err) : resolve(addr)))),
    ).rejects.toMatchObject({ code: 'EBLOCKED' });
  });
});

let server: http.Server | undefined;
afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = undefined;
});
async function serve(handler: http.RequestListener) {
  server = http.createServer(handler);
  server.keepAliveTimeout = 1;
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}
const allowLoopbackOnly = (ip: string) => ip === '127.0.0.1';

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<title>fallback title</title>
<meta property="og:title" content="React &amp; 친구들">
<meta property="og:description" content="훅과 상태 관리">
<meta property="og:image" content="/img/cover.png">
<meta property="og:site_name" content="React">
</head><body>x</body></html>`;

describe('safeFetch / fetchOgMetadata', () => {
  it('refuses private targets with the default policy', async () => {
    const url = await serve((_q, res) => void res.end('secret'));
    await expect(safeFetch(url)).rejects.toThrow(BlockedUrlError);
    const og = await fetchOgMetadata(url);
    expect(og.ok).toBe(false);
  });

  it('fetches and parses OG metadata when the address is allowed', async () => {
    const url = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(PAGE);
    });
    const og = await fetchOgMetadata(`${url}/post`, { policy: allowLoopbackOnly });
    expect(og).toMatchObject({ ok: true, title: 'React & 친구들', description: '훅과 상태 관리', siteName: 'React', thumbnail: `${url}/img/cover.png` });
  });

  it('re-validates every redirect hop (public -> private is blocked)', async () => {
    const url = await serve((_q, res) => {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
    });
    await expect(safeFetch(url, { policy: allowLoopbackOnly })).rejects.toThrow(BlockedUrlError);
  });

  it('follows safe redirects but caps their number', async () => {
    let n = 0;
    const url = await serve((_q, res) => {
      n++;
      res.writeHead(302, { location: `/hop${n}` });
      res.end();
    });
    await expect(safeFetch(url, { policy: allowLoopbackOnly, maxRedirects: 3 })).rejects.toThrow('리디렉션');
    expect(n).toBe(4);
  });

  it('caps the body size', async () => {
    const url = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.write('<html>');
      const chunk = 'x'.repeat(64 * 1024);
      let sent = 0;
      const pump = () => {
        while (sent < 20) {
          sent++;
          if (!res.write(chunk)) return void res.once('drain', pump);
        }
        res.end();
      };
      pump();
    });
    const r = await safeFetch(url, { policy: allowLoopbackOnly, maxBytes: 100_000 });
    expect(r.truncated).toBe(true);
    expect(r.body.length).toBe(100_000);
  });

  it('times out on a server that never answers', async () => {
    const url = await serve(() => undefined);
    const t = Date.now();
    await expect(safeFetch(url, { policy: allowLoopbackOnly, timeoutMs: 200 })).rejects.toThrow();
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it('does not parse non-HTML bodies', async () => {
    const url = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      res.end('%PDF-1.7');
    });
    const og = await fetchOgMetadata(url, { policy: allowLoopbackOnly });
    expect(og).toMatchObject({ ok: true, title: null });
  });

  it('decodes legacy Korean charsets', async () => {
    const url = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=euc-kr' });
      // "<title>안녕</title>" in EUC-KR
      res.end(Buffer.concat([Buffer.from('<html><head><title>'), Buffer.from([0xbe, 0xc8, 0xb3, 0xe7]), Buffer.from('</title></head></html>')]));
    });
    expect((await fetchOgMetadata(url, { policy: allowLoopbackOnly })).title).toBe('안녕');
  });
});

describe('parseOgMetadata', () => {
  it('prefers og over twitter over <title>, and only keeps http(s) images', () => {
    const m = parseOgMetadata('<head><title>T</title><meta name="twitter:title" content="TW"><meta property="og:image" content="javascript:x"></head>', 'https://a.com/x');
    expect(m).toMatchObject({ title: 'TW', thumbnail: null });
    expect(parseOgMetadata('<head><title> Plain &lt;b&gt; </title></head>', 'https://a.com').title).toBe('Plain <b>');
  });
});

describe('url intent helpers', () => {
  it('extracts and trims urls', () => {
    expect(extractUrls('이거 봐 https://react.dev/learn, 그리고 (https://a.com/x?y=1).')).toEqual(['https://react.dev/learn', 'https://a.com/x?y=1']);
  });
  it('saves a link by itself when it comes alone', () => {
    expect(isLinkDrop('https://react.dev/learn')).toBe(true);
    expect(isLinkDrop('https://react.dev/learn\nhttps://a.com/x')).toBe(true);
    expect(isLinkDrop('링크 없음')).toBe(false);
  });
  it.each([
    '나중에 볼 거 https://react.dev/learn',
    'https://react.dev/learn 북마크로 저장해줘',
    'https://react.dev/learn 저장',
    'https://react.dev/learn 이거 기억해둬',
    'https://react.dev/learn 나중에 볼게',
    'https://react.dev/learn 나중에 읽을게요.',
    'save this https://react.dev/learn',
    'https://react.dev/learn read later',
    'bookmark https://react.dev/learn',
  ])('saves a link by itself when the person asks to keep it: %s', (text) => {
    expect(isLinkDrop(text)).toBe(true);
  });
  it.each([
    'https://github.com/meta/astryx 이거 리액트 전용이지?',
    'https://react.dev/learn 이게 뭐야',
    'https://react.dev/learn 요약해줘',
    'what is this https://react.dev/learn',
    'https://react.dev/learn 이거',
    // a save word inside a question or a refusal is not a request to save
    'https://react.dev/learn 이거 저장했었나?',
    '이거 저장했었나 https://react.dev/learn?',
    'https://react.dev/learn 이거 저장했었나',
    'https://react.dev/learn 저장하지 마',
    "don't save https://react.dev/learn",
    'did I save https://react.dev/learn',
    'https://react.dev/learn 나중에 알려줘',
    '이 글 읽고 요약해줘 https://react.dev/learn 핵심만 정리해서 알려줘',
  ])('leaves a link with a question or another request to the assistant: %s', (text) => {
    expect(isLinkDrop(text)).toBe(false);
  });
});

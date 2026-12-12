import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { call } from './helpers.js';

describe('release downloads', () => {
  it('serves the update manifest to anyone, without a token', async () => {
    await env.RELEASES_BUCKET.put('pc/latest.json', JSON.stringify({ version: '0.2.0' }));
    const res = await call('/releases/pc/latest.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    expect(await res.json()).toEqual({ version: '0.2.0' });
  });

  it('serves an installer with its size and a long cache time', async () => {
    await env.RELEASES_BUCKET.put('pc/Tarry_0.2.0_darwin-aarch64.app.tar.gz', new Uint8Array(2048));
    const res = await call('/releases/pc/Tarry_0.2.0_darwin-aarch64.app.tar.gz');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/gzip');
    expect(res.headers.get('content-length')).toBe('2048');
    expect(res.headers.get('cache-control')).toContain('immutable');
    expect((await res.arrayBuffer()).byteLength).toBe(2048);
  });

  it('answers 304 when the caller already has this version', async () => {
    await env.RELEASES_BUCKET.put('pc/latest.json', '{"version":"0.2.0"}');
    const etag = (await call('/releases/pc/latest.json')).headers.get('etag')!;
    const again = await call('/releases/pc/latest.json', { headers: { 'if-none-match': etag } });
    expect(again.status).toBe(304);
  });

  it('is 404 for a file that is not there and for a path that is not folder/file', async () => {
    expect((await call('/releases/pc/nope.json')).status).toBe(404);
    expect((await call('/releases/pc')).status).toBe(404);
    expect((await call('/releases/..%2Fsecret/latest.json')).status).toBe(404);
    expect((await call('/releases/pc/.hidden')).status).toBe(404);
  });

  it('cannot be written through the Worker', async () => {
    const res = await call('/releases/pc/latest.json', { method: 'POST', body: '{}' });
    expect(res.status).toBe(404);
    expect(await env.RELEASES_BUCKET.get('pc/evil.json')).toBeNull();
  });
});

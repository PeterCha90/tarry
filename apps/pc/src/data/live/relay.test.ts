import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKey } from '@tarry/relay/client';
import { createEncryptedRelay } from './relay';

describe('encrypted relay upload progress', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reports (sent, total) of the encrypted blob through onProgress', async () => {
    vi.stubGlobal('XMLHttpRequest', undefined); // force the fetch fallback transport
    const key = generateKey();
    const f = vi.fn(async () => new Response(JSON.stringify({ id: 'tr1', fileName: 'a.txt' }), { status: 200 }));
    const relay = createEncryptedRelay({ baseUrl: 'http://r.test', getToken: async () => 'T', getFileKey: async () => key, fetch: f as unknown as typeof fetch });
    const seen: Array<[number, number]> = [];
    expect(await relay.upload({ data: new Uint8Array(10), fileName: 'a.txt', onProgress: (s, t) => seen.push([s, t]) })).toEqual({ id: 'tr1' });
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[0]![0]).toBe(0);
    const last = seen[seen.length - 1]!;
    expect(last[0]).toBe(last[1]);
    expect(last[1]).toBeGreaterThan(10); // header + auth tag
  });

  it('uploads without onProgress as before', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ id: 'tr2' }), { status: 200 }));
    const relay = createEncryptedRelay({ baseUrl: 'http://r.test', getToken: async () => 'T', getFileKey: async () => generateKey(), fetch: f as unknown as typeof fetch });
    expect(await relay.upload({ data: new Uint8Array(3), fileName: 'b' })).toEqual({ id: 'tr2' });
  });
});

describe('encrypted relay: delete', () => {
  const setup = (reply: () => Response) => {
    const key = generateKey();
    const f = vi.fn(async (_url: unknown, _init?: RequestInit) => reply());
    const relay = createEncryptedRelay({ baseUrl: 'http://r.test', getToken: async () => 'T', getFileKey: async () => key, fetch: f as unknown as typeof fetch });
    return { relay, f, call: () => [String(f.mock.calls[0]![0]), f.mock.calls[0]![1]?.method] };
  };

  it('remove deletes the server copy', async () => {
    const { relay, call } = setup(() => new Response(null, { status: 204 }));
    await relay.remove('tr1');
    expect(call()).toEqual(['http://r.test/files/tr1', 'DELETE']);
  });
});

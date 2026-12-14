import { describe, expect, it } from 'vitest';
import { decryptBytes, generateKey, keyFromBase64Url, keyToBase64Url } from '@tarry/relay/client';
import { createRelayUploader } from '../src/storage/relay.js';
import { DEVICE } from './helpers/tool-context.js';

const ID = '88888888-8888-4888-8888-888888888888';

/** The parts of supabase-js the uploader uses: the user's metadata and the relay-token function. */
function fakeSb(meta: Record<string, unknown>) {
  const invoked: unknown[] = [];
  const sb = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'u', user_metadata: { ...meta } } }, error: null }),
      updateUser: async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(meta, data);
        return { data: {}, error: null };
      },
    },
    functions: {
      invoke: async (name: string, opts: unknown) => {
        invoked.push({ name, opts });
        return { data: { token: 'relay-tok' }, error: null };
      },
    },
  };
  return { sb: sb as never, meta, invoked };
}

function fakeRelay() {
  const calls: { method: string; url: string; headers: Headers; body: Uint8Array | null }[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const body = init?.body ? new Uint8Array(init.body as ArrayBuffer) : null;
    calls.push({ method: init?.method ?? 'GET', url: String(input), headers: new Headers(init?.headers), body });
    if (init?.method === 'POST') return new Response(JSON.stringify({ id: ID, size: body?.length ?? 0 }), { status: 201, headers: { 'content-type': 'application/json' } });
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe('createRelayUploader', () => {
  it('encrypts with the account key, sends it to keep for 48 h with a device token, and returns the transfer id', async () => {
    const key = generateKey();
    const { sb, invoked } = fakeSb({ file_key: keyToBase64Url(key) });
    const relay = fakeRelay();
    const up = createRelayUploader({ baseUrl: 'https://relay.test/', sb, deviceId: DEVICE, fetch: relay.fetchImpl });
    const plain = new TextEncoder().encode('console.log("hi")');
    expect(await up.upload(plain, '앱.zip', 'application/zip')).toBe(ID);
    const post = relay.calls.find((c) => c.method === 'POST')!;
    expect(post.url).toBe('https://relay.test/files');
    expect(post.headers.get('authorization')).toBe('Bearer relay-tok');
    expect(post.headers.get('x-tarry-retain')).toBe('1');
    expect(decodeURIComponent(post.headers.get('x-tarry-file-name')!)).toBe('앱.zip');
    expect(Buffer.from(post.body!.subarray(0, 4)).toString()).toBe('TRY1');
    expect(new TextDecoder().decode(await decryptBytes(key, post.body!))).toBe('console.log("hi")');
    expect(invoked).toEqual([{ name: 'relay-token', opts: { body: { device_id: DEVICE } } }]);
    await up.remove(ID);
    expect(relay.calls.at(-1)).toMatchObject({ method: 'DELETE', url: `https://relay.test/files/${ID}` });
  });

  it('makes the account key when no device has one yet, and uses it', async () => {
    const { sb, meta } = fakeSb({});
    const relay = fakeRelay();
    const up = createRelayUploader({ baseUrl: 'https://relay.test', sb, deviceId: DEVICE, fetch: relay.fetchImpl });
    await up.upload(new Uint8Array([1, 2, 3]), 'a.bin', null);
    expect(typeof meta.file_key).toBe('string');
    const body = relay.calls.find((c) => c.method === 'POST')!.body!;
    expect([...(await decryptBytes(keyFromBase64Url(meta.file_key as string), body))]).toEqual([1, 2, 3]);
  });
});

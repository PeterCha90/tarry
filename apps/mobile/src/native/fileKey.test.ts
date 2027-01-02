import { createStorageApi, type ClientContext } from '@tarry/client';
import { decryptBytes, encryptBytes, generateKey, keyToBase64Url } from '@tarry/relay/client';
import { FILE_KEY_FIELD, createAccountFileKey, createRelayFiles } from './fileTransfer';
import { createReactNativeCryptoProvider } from './rnCrypto';

jest.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: { document: '/doc' } }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => false, shareAsync: async () => undefined }));

function fakeAuth(initial: Record<string, unknown> | null = {}) {
  // one metadata record per account; `state.user` is who is signed in
  const state = { user: 'user-a', failReads: false };
  const metas: Record<string, Record<string, unknown> | null> = { 'user-a': initial };
  const writes: Record<string, unknown>[] = [];
  return {
    writes,
    state,
    auth: {
      userId: async () => state.user,
      getUserMetadata: async () => {
        if (state.failReads) throw new Error('network');
        await Promise.resolve();
        return metas[state.user] ?? null;
      },
      setUserMetadata: async (data: Record<string, unknown>) => {
        writes.push(data);
        metas[state.user] = { ...(metas[state.user] ?? {}), ...data };
      },
    },
  };
}

describe('account file key', () => {
  it('reuses the key another device already stored in the user metadata', async () => {
    const key = generateKey();
    const { auth, writes } = fakeAuth({ [FILE_KEY_FIELD]: keyToBase64Url(key) });
    expect(Array.from(await createAccountFileKey(auth)())).toEqual(Array.from(key));
    expect(writes).toHaveLength(0);
  });

  it('creates the key once when the account has none', async () => {
    const { auth, writes } = fakeAuth({});
    const getKey = createAccountFileKey(auth);
    const first = await getKey();
    expect(first).toHaveLength(32);
    expect(await getKey()).toBe(first);
    expect(writes).toHaveLength(1);
    expect(typeof writes[0]?.[FILE_KEY_FIELD]).toBe('string');
  });

  it('creates the key once when several callers ask at the same time', async () => {
    const { auth, writes } = fakeAuth({});
    const getKey = createAccountFileKey(auth);
    const [a, b] = await Promise.all([getKey(), getKey()]);
    expect(a).toBe(b);
    expect(writes).toHaveLength(1);
  });

  it('does not hand the previous account its key after another account signs in', async () => {
    const { auth, state } = fakeAuth({});
    const getKey = createAccountFileKey(auth);
    const keyA = await getKey();
    state.user = 'user-b';
    const keyB = await getKey();
    expect(Array.from(keyB)).not.toEqual(Array.from(keyA));
    state.user = 'user-a';
    expect(Array.from(await getKey())).toEqual(Array.from(keyA));
  });

  it('never replaces the key when the account could not be read', async () => {
    const key = generateKey();
    const { auth, writes, state } = fakeAuth({ [FILE_KEY_FIELD]: keyToBase64Url(key) });
    const getKey = createAccountFileKey(auth);
    state.failReads = true;
    await expect(getKey()).rejects.toThrow('network');
    expect(writes).toHaveLength(0);
    state.failReads = false;
    expect(Array.from(await getKey())).toEqual(Array.from(key));
  });

  it('opens a file the PC encrypted (WebCrypto) and the PC opens what the phone encrypted', async () => {
    const key = generateKey();
    const { auth } = fakeAuth({ [FILE_KEY_FIELD]: keyToBase64Url(key) });
    const getFileKey = createAccountFileKey(auth);
    const plain = new TextEncoder().encode('PC에서 보낸 파일');
    const fromPc = await encryptBytes(key, plain); // default provider = WebCrypto, as on the PC

    let uploaded: Uint8Array | null = null;
    const fetchStub = (async (url: string, init?: { method?: string; body?: unknown }) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response(fromPc as never, { status: 200 });
      uploaded = new Uint8Array(await new Response(init?.body as never).arrayBuffer());
      return new Response(JSON.stringify({ id: 't1', size: uploaded.length, expires_at: new Date().toISOString() }), { status: 201, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const { relay } = createRelayFiles({ baseUrl: 'http://relay.test', getToken: async () => 'tok', getFileKey, fetch: fetchStub });

    expect(new TextDecoder().decode(await relay.download('t1'))).toBe('PC에서 보낸 파일');

    await relay.upload({ data: new TextEncoder().encode('폰에서 보낸 파일'), fileName: 'a.txt' });
    expect(uploaded).not.toBeNull();
    const opened = await decryptBytes(key, uploaded as unknown as Uint8Array); // WebCrypto side
    expect(new TextDecoder().decode(opened)).toBe('폰에서 보낸 파일');
    // sanity: the RN provider is the one in use on the phone
    expect(createReactNativeCryptoProvider().subtle).toBeDefined();
  });
  it('hands the abort signal to the upload, and does not start one that was cancelled during encryption', async () => {
    const key = generateKey();
    const { auth } = fakeAuth({ [FILE_KEY_FIELD]: keyToBase64Url(key) });
    const controller = new AbortController();
    let seen: AbortSignal | null | undefined;
    const fetchStub = (async (_url: string, init?: { signal?: AbortSignal | null }) => {
      seen = init?.signal;
      // the request is in flight when the user cancels; fetch rejects like the real one
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        controller.abort();
      });
    }) as unknown as typeof fetch;
    const { relay } = createRelayFiles({ baseUrl: 'http://relay.test', getToken: async () => 'tok', getFileKey: createAccountFileKey(auth), fetch: fetchStub });
    await expect(relay.upload({ data: new Uint8Array([1]), fileName: 'a.txt', signal: controller.signal })).rejects.toThrow();
    expect(seen).toBeTruthy();
    expect(seen?.aborted).toBe(true);

    // already cancelled once the bytes are sealed: nothing goes out
    const calls: unknown[] = [];
    const quiet = (async (...a: unknown[]) => {
      calls.push(a);
      return new Response('{}', { status: 201 });
    }) as unknown as typeof fetch;
    const second = createRelayFiles({ baseUrl: 'http://relay.test', getToken: async () => 'tok', getFileKey: createAccountFileKey(auth), fetch: quiet });
    const done = new AbortController();
    done.abort();
    await expect(second.relay.upload({ data: new Uint8Array([1]), fileName: 'b.txt', signal: done.signal })).rejects.toThrow('aborted');
    expect(calls).toHaveLength(0);
  });
  it('sends the retain header only for uploads that ask for it (보관소)', async () => {
    const key = generateKey();
    const { auth } = fakeAuth({ [FILE_KEY_FIELD]: keyToBase64Url(key) });
    const seen: Array<Record<string, string>> = [];
    const fetchStub = (async (_url: string, init?: { headers?: Record<string, string> | Headers }) => {
      const h = init?.headers;
      seen.push(h instanceof Headers ? Object.fromEntries(h.entries()) : Object.fromEntries(Object.entries(h ?? {}).map(([k, v]) => [k.toLowerCase(), v])));
      return new Response(JSON.stringify({ id: 't1', size: 1, expires_at: new Date().toISOString() }), { status: 201, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const { relay } = createRelayFiles({ baseUrl: 'http://relay.test', getToken: async () => 'tok', getFileKey: createAccountFileKey(auth), fetch: fetchStub });
    await relay.upload({ data: new Uint8Array([1]), fileName: 'a.txt', retain: true });
    await relay.upload({ data: new Uint8Array([1]), fileName: 'b.txt' });
    expect(seen[0]?.['x-tarry-retain']).toBe('1');
    expect(seen[1]?.['x-tarry-retain']).toBeUndefined();
  });
});

describe('relay adapter: kept files', () => {
  const key = new Uint8Array(32).fill(9);
  function adapter(reply: (method: string, url: string) => Response) {
    const calls: { method: string; url: string; body?: unknown; headers?: Record<string, string> }[] = [];
    const fetchStub = (async (url: string, init: RequestInit & { headers?: Record<string, string> } = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ method, url: String(url), body: init.body, ...(init.headers ? { headers: init.headers } : {}) });
      return reply(method, String(url));
    }) as unknown as typeof fetch;
    const { relay } = createRelayFiles({ baseUrl: 'http://relay.test', getToken: async () => 'tok', getFileKey: async () => key, fetch: fetchStub });
    return { relay, calls };
  }
  const json = (body: unknown, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body), json: async () => body, headers: { get: () => null } }) as unknown as Response;

  it('really deletes the server copy, and a file already gone is fine', async () => {
    const a = adapter(() => json(null, 204));
    await a.relay.remove!('t1');
    expect(a.calls[0]).toMatchObject({ method: 'DELETE', url: 'http://relay.test/files/t1' });
    const gone = adapter(() => json({ error: 'not_found', message: 'gone' }, 404));
    await expect(gone.relay.remove!('t1')).resolves.toBeUndefined();
    const broken = adapter(() => json({ error: 'internal', message: 'no' }, 500));
    await expect(broken.relay.remove!('t1')).rejects.toThrow();
  });

  it('deleting a file in the drawer removes its server copy', async () => {
    const a = adapter(() => json(null, 204));
    // the entry is gone, and neither a memo nor another entry uses the blob any more
    const query = () => {
      const result = { data: [], error: null };
      const chain: Record<string, unknown> = {
        then: (done: (v: unknown) => void) => done(result),
        maybeSingle: async () => ({ data: { transfer_id: 't1' }, error: null }),
      };
      for (const m of ['delete', 'select', 'eq', 'contains', 'limit']) chain[m] = () => chain;
      return chain;
    };
    const storage = createStorageApi({ supabase: { from: query }, relay: a.relay } as unknown as ClientContext);
    await storage.deleteFile('f1');
    expect(a.calls.map((c) => `${c.method} ${c.url}`)).toEqual(['DELETE http://relay.test/files/t1']);
  });

  it('asks which files are missing and what is used', async () => {
    const a = adapter((_m, url) => (url.endsWith('/usage') ? json({ used_bytes: 7, quota_bytes: 9 }) : json({ missing: ['b'] })));
    expect(await a.relay.missing!(['a', 'b'])).toEqual(['b']);
    expect(await a.relay.usage!()).toEqual({ usedBytes: 7, quotaBytes: 9 });
  });

  it('encrypts a restored file like an upload', async () => {
    const a = adapter(() => json({ id: 't1' }));
    const plain = new Uint8Array([1, 2, 3, 4]);
    expect(await a.relay.restore!('t1', { data: plain, fileName: 'a.png', retain: true })).toEqual({ id: 't1' });
    expect(a.calls[0]).toMatchObject({ method: 'POST', url: 'http://relay.test/files/t1' });
    const sent = new Uint8Array(a.calls[0]!.body as ArrayBuffer);
    expect(await decryptBytes(key, sent, { provider: createReactNativeCryptoProvider() })).toEqual(plain);
  });
});

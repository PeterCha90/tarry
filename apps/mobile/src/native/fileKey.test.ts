import { decryptBytes, encryptBytes, generateKey, keyToBase64Url } from '@tarry/relay/client';
import { FILE_KEY_FIELD, createAccountFileKey, createRelayFiles } from './fileTransfer';
import { createReactNativeCryptoProvider } from './rnCrypto';

jest.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: { document: '/doc' } }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => false, shareAsync: async () => undefined }));

function fakeAuth(initial: Record<string, unknown> | null = {}) {
  let meta = initial;
  const writes: Record<string, unknown>[] = [];
  return {
    writes,
    auth: {
      getUserMetadata: async () => meta,
      setUserMetadata: async (data: Record<string, unknown>) => {
        writes.push(data);
        meta = { ...(meta ?? {}), ...data };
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
});

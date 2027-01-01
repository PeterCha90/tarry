import { exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RelayClient, RelayError, decryptBytes, encryptBytes, generateKey, type Progress, type UploadTransport } from '../src/client.js';
import { BASE, bytes, FakeSupabase, principal, sleep, tokenFor } from './helpers.js';

let supabase: FakeSupabase;
beforeEach(() => {
  supabase = new FakeSupabase();
  supabase.install();
});
afterEach(() => vi.restoreAllMocks());

const workerFetch: typeof fetch = (input, init) => exports.default.fetch(new Request(input as RequestInfo, init));

function clientFor(p: ReturnType<typeof principal>, extra: { getToken?: (c: { refresh: boolean }) => Promise<string> } = {}) {
  return new RelayClient({
    baseUrl: BASE + '/',
    fetch: workerFetch,
    getToken: extra.getToken ?? (() => tokenFor(p)),
  });
}

describe('RelayClient against the Worker', () => {
  it('encrypts, uploads with progress, downloads, decrypts and acks', async () => {
    const phone = principal();
    const pc = principal(phone.userId);
    supabase.devices.set(phone.userId, [phone.deviceId, pc.deviceId]);
    const key = generateKey();
    const plain = bytes(200_000);
    const sealed = await encryptBytes(key, plain);

    const progress: Progress[] = [];
    const info = await clientFor(phone).uploadFile(sealed, {
      fileName: '여행 사진.png',
      mimeType: 'image/png',
      onProgress: (p) => progress.push(p),
    });
    expect(info.file_name).toBe('여행 사진.png');
    expect(progress.at(-1)).toEqual({ loaded: sealed.length, total: sealed.length });

    const pcClient = clientFor(pc);
    const dlProgress: Progress[] = [];
    const file = await pcClient.downloadFile(info.id, { onProgress: (p) => dlProgress.push(p) });
    expect(file.fileName).toBe('여행 사진.png');
    expect(file.mimeType).toBe('image/png');
    expect(dlProgress.at(-1)?.loaded).toBe(sealed.length);
    expect(await decryptBytes(key, file.data)).toEqual(plain);

    const ack = await pcClient.ackFile(info.id);
    expect(ack.status).toBe('completed');
    await expect(pcClient.downloadFile(info.id)).rejects.toMatchObject({ status: 410, code: 'gone' });
  });

  it('retain keeps the file after a single-device upload so the uploader can fetch it again', async () => {
    const me = principal();
    supabase.devices.set(me.userId, [me.deviceId]);
    const c = clientFor(me);
    const plain = bytes(500);
    const info = await c.uploadFile(plain, { fileName: 'n.md', retain: true });
    expect(info.status).toBe('active');
    expect((await c.downloadFile(info.id)).data).toEqual(plain);
    expect((await c.downloadFile(info.id)).data).toEqual(plain);
  });

  it('asks about 1500 files in two requests', async () => {
    const p = principal();
    const sizes: number[] = [];
    const c = new RelayClient({
      baseUrl: BASE,
      getToken: () => tokenFor(p),
      fetch: (input, init) => {
        sizes.push((JSON.parse(String(init?.body)) as { ids: string[] }).ids.length);
        return workerFetch(input, init);
      },
    });
    const ids = Array.from({ length: 1500 }, () => crypto.randomUUID());
    expect(await c.missingFiles(ids)).toEqual(ids);
    expect(sizes).toEqual([1000, 500]);
  });

  it('restores a file under its id and reads usage', async () => {
    const me = principal();
    supabase.devices.set(me.userId, [me.deviceId]);
    const id = crypto.randomUUID();
    supabase.storageFiles.push({ userId: me.userId, transferId: id });
    const c = clientFor(me);
    expect((await c.restoreFile(id, bytes(300), { fileName: 'a.md', retain: true })).id).toBe(id);
    expect((await c.downloadFile(id)).data).toEqual(bytes(300));
    expect(await c.usage()).toEqual({ used_bytes: 300, quota_bytes: 1_073_741_824 });
    await expect(c.restoreFile(id, bytes(300))).rejects.toMatchObject({ status: 409, code: 'already_exists' });
  });

  it('reports a full account as quota_exceeded', async () => {
    const c = new RelayClient({
      baseUrl: BASE,
      getToken: () => 'x',
      uploadTransport: async () => ({ status: 507, text: JSON.stringify({ error: 'quota_exceeded', message: 'full' }) }),
    });
    const err = await c.uploadFile(bytes(3)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RelayError);
    expect(err).toMatchObject({ status: 507, code: 'quota_exceeded' });
  });

  it('manages backups', async () => {
    const p = principal();
    const c = clientFor(p);
    const a = await c.uploadBackup(bytes(30));
    await sleep(4);
    const b = await c.uploadBackup(bytes(40));
    expect((await c.listBackups()).map((x) => x.id)).toEqual([b.id, a.id]);
    expect(await c.downloadBackup(a.id)).toEqual(bytes(30));
    await c.deleteBackup(a.id);
    expect((await c.listBackups()).map((x) => x.id)).toEqual([b.id]);
    await expect(c.downloadBackup(a.id)).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('maps relay errors to RelayError and retries once with a refreshed token on 401', async () => {
    const p = principal();
    const calls: boolean[] = [];
    const c = clientFor(p, {
      getToken: async ({ refresh }) => {
        calls.push(refresh);
        return refresh ? tokenFor(p) : 'stale-token';
      },
    });
    expect(await c.listBackups()).toEqual([]);
    expect(calls).toEqual([false, true]);

    const broken = clientFor(p, { getToken: async () => 'always-bad' });
    const err = await broken.listBackups().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RelayError);
    expect(err).toMatchObject({ status: 401, code: 'unauthorized' });
  });

  it('uses an injected upload transport and refreshes tokens there too', async () => {
    const p = principal();
    const seen: Array<{ auth: string; length: string | undefined }> = [];
    const transport: UploadTransport = async (req) => {
      seen.push({ auth: req.headers.authorization ?? '', length: req.headers['content-length'] });
      if (seen.length === 1) return { status: 401, text: JSON.stringify({ error: 'unauthorized', message: 'expired' }) };
      return { status: 201, text: JSON.stringify({ id: 'x', size: 3, created_at: 'now' }) };
    };
    const c = new RelayClient({ baseUrl: BASE, fetch: workerFetch, uploadTransport: transport, getToken: ({ refresh }) => (refresh ? 'fresh' : 'old') });
    const info = await c.uploadBackup(new Uint8Array([1, 2, 3]));
    expect(info.id).toBe('x');
    expect(seen).toEqual([
      { auth: 'Bearer old', length: '3' },
      { auth: 'Bearer fresh', length: '3' },
    ]);
  });

  it('reports network failures as RelayError(code=network)', async () => {
    const c = new RelayClient({
      baseUrl: BASE,
      getToken: () => 'x',
      fetch: async () => {
        throw new TypeError('offline');
      },
    });
    await expect(c.listBackups()).rejects.toMatchObject({ status: 0, code: 'network' });
    await expect(c.uploadBackup(bytes(3))).rejects.toMatchObject({ code: 'network' });
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileTransfer, Subscription } from '@tarry/shared';
import { TarryError, describeError, fromFunctionError, toTarryError } from '../../src/errors.js';
import { createDevicesApi } from '../../src/devices.js';
import { memoryKeyStore } from '../helpers/fake-supabase.js';
import { createFetchRelayClient, createFilesApi, MAX_FILE_BYTES, receiptOf } from '../../src/files.js';
import { createJobsApi } from '../../src/jobs.js';
import { createMemoryApi, parseMemoryResult } from '../../src/memory.js';
import { AVATAR_BUCKET, createProfileApi, DOG_PRESET_IDS, isDogPresetId } from '../../src/profile.js';
import { createRealtimeHub, type DbChange } from '../../src/realtime.js';
import { deriveSubscriptionStatus } from '../../src/subscription.js';
import type { RelayClient } from '../../src/types.js';
import { escapeLike, quoteFilterValue, uuidv4 } from '../../src/util.js';
import { fakeSupabase, makeCtx, op, type Call } from '../helpers/fake-supabase.js';

describe('errors', () => {
  it('maps server error messages to stable codes', () => {
    expect(toTarryError({ message: 'core_device_exists' }).code).toBe('core_device_exists');
    expect(toTarryError({ message: 'reminder_limit_exceeded: max 5 reminders per target' }).code).toBe('reminder_limit_exceeded');
    expect(toTarryError({ message: 'JWT expired' }).code).toBe('not_authenticated');
    expect(toTarryError({ message: 'weird' }).code).toBe('unknown');
    const e = new TarryError('timeout');
    expect(toTarryError(e)).toBe(e);
  });
  it('has Korean copy for known codes and a fallback', () => {
    expect(describeError(new TarryError('core_offline'))).toBe('PC가 오프라인이에요');
    expect(describeError(new Error('x'))).toContain('문제가 생겼어요');
  });
});

describe('edge function errors', () => {
  const httpError = (status: number, body: unknown) => ({
    name: 'FunctionsHttpError',
    message: 'Edge Function returned a non-2xx status code',
    context: new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  });

  it('keeps the function error code, message and extra fields', async () => {
    const e = await fromFunctionError(httpError(429, { error: 'too_many_attempts', message: '잠시 후', retry_after_seconds: 600 }));
    expect(e).toMatchObject({ code: 'too_many_attempts', message: '잠시 후', details: { retry_after_seconds: 600, status: 429, serverCode: 'too_many_attempts' } });
  });
  it('unknown server codes stay "unknown" but keep serverCode', async () => {
    const e = await fromFunctionError(httpError(500, { error: 'internal_error', message: 'x' }));
    expect(e).toMatchObject({ code: 'unknown', details: { serverCode: 'internal_error' } });
  });
  it('404 and network failures mean the function is not available', async () => {
    expect((await fromFunctionError(httpError(404, 'not found'))).code).toBe('function_unavailable');
    expect((await fromFunctionError({ name: 'FunctionsFetchError', message: 'x' })).code).toBe('function_unavailable');
  });
  it('subscription_expired from a job insert is recognised (SUB-4)', () => {
    expect(toTarryError({ message: 'subscription_expired' }).code).toBe('subscription_expired');
    expect(describeError(new TarryError('subscription_expired'))).toContain('구독이 만료');
  });
});

describe('devices.bindSession', () => {
  it('binds the stored device id (best effort) and is a no-op without a device', async () => {
    const fake = fakeSupabase(() => ({ error: { message: 'function does not exist' } }));
    const api = createDevicesApi(makeCtx(fake, { keyStore: memoryKeyStore({ deviceId: 'dev-3', secretKey: 'a', publicKey: 'b' }) }));
    await expect(api.bindSession()).resolves.toBeUndefined(); // errors are swallowed
    expect(fake.calls[0]).toMatchObject({ kind: 'rpc', name: 'bind_device_session' });
    expect(op(fake.calls[0] as Call, 'args')).toEqual([{ p_device_id: 'dev-3' }]);
    const none = fakeSupabase();
    await createDevicesApi(makeCtx(none, { keyStore: memoryKeyStore(null) })).bindSession();
    expect(none.calls).toHaveLength(0);
  });
});

describe('util', () => {
  it('uuidv4 is a valid v4 uuid', () => {
    expect(uuidv4()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it('escapes like wildcards and filter quotes', () => {
    expect(escapeLike('50%_a\\')).toBe('50\\%\\_a\\\\');
    expect(quoteFilterValue('a"b,c')).toBe('"a\\"b,c"');
  });
});

describe('profile api', () => {
  const upsertEcho = (c: Call) => ({ data: { ...(op(c, 'upsert')?.[0] as object) } });

  it('exposes 11 dog presets dog-01..dog-11', () => {
    expect(DOG_PRESET_IDS).toHaveLength(11);
    expect(DOG_PRESET_IDS[0]).toBe('dog-01');
    expect(DOG_PRESET_IDS[10]).toBe('dog-11');
    expect(isDogPresetId('dog-12')).toBe(false);
  });

  it('setPreset clears a custom image; rejects unknown presets', async () => {
    const fake = fakeSupabase(upsertEcho);
    const api = createProfileApi(makeCtx(fake));
    await api.setPreset('dog-07');
    expect(op(fake.calls[0] as Call, 'upsert')?.[0]).toEqual({ user_id: 'user-1', preset_id: 'dog-07', image_url: null });
    await expect(api.setPreset('dog-99' as never)).rejects.toMatchObject({ code: 'validation' });
  });

  it('setName trims and bounds the name', async () => {
    const fake = fakeSupabase(upsertEcho);
    const api = createProfileApi(makeCtx(fake));
    await api.setName(' 코코 ');
    expect(op(fake.calls[0] as Call, 'upsert')?.[0]).toMatchObject({ name: '코코' });
    await expect(api.setName('')).rejects.toMatchObject({ code: 'validation' });
    await expect(api.setName('x'.repeat(41))).rejects.toMatchObject({ code: 'validation' });
  });

  it('uploadAvatar stores under {uid}/ in the avatars bucket and points the profile at the public url', async () => {
    const fake = fakeSupabase(upsertEcho);
    const api = createProfileApi(makeCtx(fake, { now: () => 1234 }));
    const p = await api.uploadAvatar({ data: new Uint8Array([1, 2, 3]), contentType: 'image/png' });
    expect(fake.storage.upload).toHaveBeenCalledWith('user-1/avatar-1234.png', expect.any(Uint8Array), {
      contentType: 'image/png',
      upsert: false,
    });
    expect(p).toMatchObject({ image_url: `http://storage/user-1/avatar-1234.png`, preset_id: null });
    expect(AVATAR_BUCKET).toBe('avatars');
  });

  it('uploadAvatar rejects wrong types and > 5 MB; removes the file when the profile update fails', async () => {
    const fake = fakeSupabase(() => ({ error: { message: 'nope' } }));
    const api = createProfileApi(makeCtx(fake));
    await expect(api.uploadAvatar({ data: new Uint8Array(1), contentType: 'image/gif' as never })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.uploadAvatar({ data: new Uint8Array(5 * 1024 * 1024 + 1), contentType: 'image/png' })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.uploadAvatar({ data: { arrayBuffer: async () => new ArrayBuffer(4), size: 4 }, contentType: 'image/webp' })).rejects.toBeDefined();
    expect(fake.storage.remove).toHaveBeenCalledTimes(1);
  });
});

describe('memory api (MEM-6/7)', () => {
  it('parses the runtime result tolerantly', () => {
    expect(parseMemoryResult({ pages: [{ page_path: 'a/b.md', title: 'T', snippet: 'S' }, { nope: 1 }], cursor: 'c2' })).toEqual({
      pages: [{ pagePath: 'a/b.md', title: 'T', excerpt: 'S', updatedAt: undefined, project: undefined, kind: 'note' }],
      cursor: 'c2',
    });
    expect(parseMemoryResult([{ path: 'x.md' }]).pages[0]?.pagePath).toBe('x.md');
    expect(parseMemoryResult(null)).toEqual({ pages: [], cursor: null });
  });

  it('reads what the runtime sends: text, update time, project, trust (ai-memory 3.7.3 via memory_list)', () => {
    const [page] = parseMemoryResult({
      items: [{
        path: 'tarry/assistant/conversations/2026-12-07/run.md',
        title: '내일 오전 일정 알려줘',
        text: '내일 오전에는 **팀 회의**가 10시에 있어요. 그 전에 &quot;자료 정리&quot;를 끝내요.',
        trust: 'operator_authored',
        project: 'assistant',
        updatedAt: '2026-12-07T07:45:33.767Z',
      }],
    }).pages;
    expect(page).toEqual({
      pagePath: 'tarry/assistant/conversations/2026-12-07/run.md',
      title: '내일 오전 일정 알려줘',
      excerpt: '내일 오전에는 팀 회의가 10시에 있어요. 그 전에 "자료 정리"를 끝내요.',
      updatedAt: '2026-12-07T07:45:33.767Z',
      project: 'assistant',
      kind: 'conversation',
      trust: 'operator_authored',
    });
  });

  it('titles an old page (file-name title) with the first sentence of its text', () => {
    const path = 'tarry/assistant/conversations/2026-12-07/744d2857-b161-4e90-b80e-4127210ab731.md';
    const [old] = parseMemoryResult({ items: [{ path, text: '내 이름 기억해? 네, **피터**라고 하셨어요.', trust: 'weird' }] }).pages;
    expect(old).toMatchObject({ title: '내 이름 기억해?', excerpt: '네, 피터라고 하셨어요.', kind: 'conversation' });
    expect(old?.trust).toBeUndefined();
    // a run id as title is ignored even when it is not the file name
    expect(parseMemoryResult([{ path: 'handoffs/x.md', title: '744d2857-b161-4e90-b80e-4127210ab731', text: '인수인계' }]).pages[0]).toMatchObject({ title: '인수인계', kind: 'handoff' });
    const long = 'ㄱ'.repeat(120);
    expect(parseMemoryResult([{ path: 'p/a.md', text: long }]).pages[0]).toMatchObject({ title: `${'ㄱ'.repeat(79)}…`, excerpt: long });
    expect(parseMemoryResult([{ path: 'p/a.md' }]).pages[0]?.title).toBeUndefined();
    expect(parseMemoryResult([{ path: 'p/a.md', title: '질문', text: '…기억(<mark>이름</mark>) 정보' }]).pages[0]?.excerpt).toBe('…기억(이름) 정보');
  });

  it('shows the model-written description instead of the start of the page', () => {
    const [page] = parseMemoryResult({
      items: [{ path: 'tarry/assistant/conversations/2026-12-01/r.md', title: '회의 시간 옮기기', description: '내일 아침 회의를 오후 3시로 옮겼어요.', text: '> 내일 아침 회의를 오후 3시로 옮겼어요. ¶ ## 사용자 …' }],
    }).pages;
    expect(page).toMatchObject({ title: '회의 시간 옮기기', excerpt: '내일 아침 회의를 오후 3시로 옮겼어요.' });
  });

  const online = new Date(Date.parse('2026-12-05T11:59:30Z')).toISOString();

  it('refuses while the Core is offline (no job is queued)', async () => {
    const fake = fakeSupabase(() => ({ data: { last_seen_at: '2026-12-05T11:00:00Z' } }));
    const ctx = makeCtx(fake);
    const api = createMemoryApi(ctx, createJobsApi(ctx));
    await expect(api.list()).rejects.toMatchObject({ code: 'core_offline' });
    expect(fake.calls.every((c) => c.name !== 'agent_jobs')).toBe(true);
  });

  it('submits a job and returns the parsed result', async () => {
    const fake = fakeSupabase((c) => {
      if (c.name === 'devices') return { data: { last_seen_at: online } };
      if (op(c, 'insert')) return { data: { id: 'j1', ...(op(c, 'insert')![0] as object) } };
      return { data: { id: 'j1', status: 'done', result: { pages: [{ page_path: 'p.md' }] } } };
    });
    const ctx = makeCtx(fake, { now: () => Date.parse('2026-12-05T12:00:00Z') });
    const api = createMemoryApi(ctx, createJobsApi(ctx));
    expect((await api.list({ limit: 5 })).pages).toHaveLength(1);
    const ins = fake.calls.find((c) => c.name === 'agent_jobs' && op(c, 'insert')) as Call;
    expect(op(ins, 'insert')?.[0]).toMatchObject({ kind: 'memory_list', payload: { limit: 5 } });
    await expect(api.search('  ')).rejects.toMatchObject({ code: 'validation' });
    await api.delete('p.md');
    const del = fake.calls.filter((c) => c.name === 'agent_jobs' && op(c, 'insert')).pop() as Call;
    expect(op(del, 'insert')?.[0]).toMatchObject({ kind: 'memory_delete', payload: { page_path: 'p.md' } });
  });
});

describe('subscription (SUB-1)', () => {
  const sub = (over: Partial<Subscription>): Subscription => ({
    user_id: 'u',
    plan: 'pro',
    status: 'active',
    store: 'apple',
    expires_at: null,
    created_at: 'x',
    updated_at: 'x',
    ...over,
  });
  const now = Date.parse('2026-12-05T00:00:00Z');
  it('derives none / active / trial / expired like the server', () => {
    expect(deriveSubscriptionStatus(null, now)).toMatchObject({ status: 'none', entitled: true, expired: false });
    expect(deriveSubscriptionStatus(sub({}), now)).toMatchObject({ status: 'active', entitled: true });
    expect(deriveSubscriptionStatus(sub({ status: 'trial' }), now)).toMatchObject({ entitled: true, trial: true });
    expect(deriveSubscriptionStatus(sub({ status: 'expired' }), now)).toMatchObject({ entitled: false, expired: true });
    const lapsed = deriveSubscriptionStatus(sub({ expires_at: '2026-12-04T00:00:00Z' }), now);
    expect(lapsed).toMatchObject({ status: 'expired', entitled: false });
    expect(lapsed.features).toEqual({ read: true, ai: false, file_share: false, backup: false }); // SUB-4: reading stays
    expect(deriveSubscriptionStatus(sub({ expires_at: '2026-12-06T00:00:00Z' }), now).entitled).toBe(true);
  });
});

describe('files', () => {
  const relay = (): RelayClient & { upload: ReturnType<typeof vi.fn>; ack: ReturnType<typeof vi.fn> } => ({
    upload: vi.fn(async () => ({ id: 'tr1' })),
    download: vi.fn(async () => new Uint8Array([9])),
    ack: vi.fn(async () => undefined),
  });

  it('send uploads via the injected relay (FILE-1) and enforces 100 MB (FILE-7)', async () => {
    const r = relay();
    const api = createFilesApi(makeCtx(fakeSupabase(), { relay: r }));
    expect(await api.send({ data: new Uint8Array(3), fileName: 'a.pdf', mimeType: 'application/pdf' })).toEqual({ transferId: 'tr1' });
    expect(r.upload).toHaveBeenCalledWith({ data: expect.any(Uint8Array), fileName: 'a.pdf', mimeType: 'application/pdf', uploaderDeviceId: 'device-1' });
    await expect(api.send({ data: { arrayBuffer: async () => new ArrayBuffer(0), size: MAX_FILE_BYTES + 1 }, fileName: 'big' })).rejects.toMatchObject({ code: 'file_too_large' });
  });

  it('send passes retain to the relay only when asked (보관소 files stay until the TTL)', async () => {
    const r = relay();
    const api = createFilesApi(makeCtx(fakeSupabase(), { relay: r }));
    await api.send({ data: new Uint8Array(1), fileName: 'n.md', retain: true });
    expect(r.upload).toHaveBeenLastCalledWith(expect.objectContaining({ retain: true }));
    await api.send({ data: new Uint8Array(1), fileName: 'n.md' });
    expect(r.upload.mock.calls.at(-1)?.[0]).not.toHaveProperty('retain');
  });

  it('send forwards onProgress to the relay only when given', async () => {
    const r = relay();
    const api = createFilesApi(makeCtx(fakeSupabase(), { relay: r }));
    const onProgress = vi.fn();
    await api.send({ data: new Uint8Array(3), fileName: 'a.pdf', onProgress });
    expect(r.upload).toHaveBeenCalledWith(expect.objectContaining({ onProgress }));
  });

  it('send forwards an abort signal to the relay only when given', async () => {
    const r = relay();
    const api = createFilesApi(makeCtx(fakeSupabase(), { relay: r }));
    const { signal } = new AbortController();
    await api.send({ data: new Uint8Array(3), fileName: 'a.pdf', signal });
    expect(r.upload).toHaveBeenLastCalledWith(expect.objectContaining({ signal }));
    await api.send({ data: new Uint8Array(3), fileName: 'a.pdf' });
    expect(r.upload.mock.calls.at(-1)?.[0]).not.toHaveProperty('signal');
  });

  it('send without a relay reports relay_unavailable', async () => {
    const api = createFilesApi(makeCtx(fakeSupabase(), { relay: null }));
    await expect(api.send({ data: new Uint8Array(1), fileName: 'x' })).rejects.toMatchObject({ code: 'relay_unavailable' });
  });

  it('receive downloads, then acks with this device id (FILE-2)', async () => {
    const r = relay();
    const api = createFilesApi(makeCtx(fakeSupabase(), { relay: r }));
    expect(await api.receive('tr1')).toEqual(new Uint8Array([9]));
    expect(r.ack).toHaveBeenCalledWith('tr1', 'device-1');
  });

  it('receiptOf: pending devices and expiry (FILE-5)', () => {
    const t = {
      id: 't',
      target_device_ids: ['a', 'b', 'c'],
      acked_device_ids: ['a'],
      expires_at: '2026-12-05T13:00:00Z',
    } as FileTransfer;
    const now = Date.parse('2026-12-05T12:00:00Z');
    expect(receiptOf(t, now)).toEqual({ transferId: 't', pendingDeviceIds: ['b', 'c'], expired: false, expiresInMs: 3_600_000 });
    expect(receiptOf(t, now + 7_200_000)).toMatchObject({ expired: true, pendingDeviceIds: [], expiresInMs: 0 });
  });

  it('fetch relay sends bearer tokens and parses ids', async () => {
    const f = vi.fn(async (url: string, init: RequestInit) => {
      void init;
      return new Response(JSON.stringify({ id: 'new' }), { status: 200 });
    });
    const client = createFetchRelayClient({ relayUrl: 'http://r.test/', getToken: async () => 'T', fetch: f as unknown as typeof fetch });
    expect(await client.upload({ data: new Uint8Array([1]), fileName: '한글.png', mimeType: 'image/png' })).toEqual({ id: 'new' });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('http://r.test/files');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer T');
    expect((init.headers as Record<string, string>)['X-File-Name']).toBe(encodeURIComponent('한글.png'));
    const bad = createFetchRelayClient({ relayUrl: 'http://r.test', getToken: async () => 'T', fetch: (async () => new Response('x', { status: 503 })) as unknown as typeof fetch });
    await expect(bad.ack('t', 'd')).rejects.toMatchObject({ code: 'relay_unavailable' });
  });
});

describe('fetch relay upload progress', () => {
  class FakeXhr {
    static last: FakeXhr;
    upload: { onprogress: ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null } = { onprogress: null };
    headers: Record<string, string> = {};
    status = 200;
    responseText = '{"id":"x1"}';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    method = '';
    url = '';
    constructor() {
      FakeXhr.last = this;
    }
    open(m: string, u: string) {
      this.method = m;
      this.url = u;
    }
    setRequestHeader(k: string, v: string) {
      this.headers[k] = v;
    }
    send() {
      this.upload.onprogress?.({ loaded: 2, total: 4, lengthComputable: true });
      this.upload.onprogress?.({ loaded: 4, total: 4, lengthComputable: true });
      this.onload?.();
    }
  }

  afterEach(() => vi.unstubAllGlobals());

  it('uses XMLHttpRequest and reports (sent, total) when onProgress is given', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const f = vi.fn();
    const client = createFetchRelayClient({ relayUrl: 'http://r.test', getToken: async () => 'T', fetch: f as unknown as typeof fetch });
    const seen: Array<[number, number]> = [];
    expect(await client.upload({ data: new Uint8Array(4), fileName: 'a.bin', onProgress: (s, t) => seen.push([s, t]) })).toEqual({ id: 'x1' });
    expect(f).not.toHaveBeenCalled();
    expect(seen).toEqual([[0, 4], [2, 4], [4, 4]]);
    expect(FakeXhr.last.url).toBe('http://r.test/files');
    expect(FakeXhr.last.headers.Authorization).toBe('Bearer T');
  });

  it('maps an XHR error status to relay_unavailable', async () => {
    vi.stubGlobal('XMLHttpRequest', class extends FakeXhr { override status = 503; });
    const client = createFetchRelayClient({ relayUrl: 'http://r.test', getToken: async () => 'T' });
    await expect(client.upload({ data: new Uint8Array(1), fileName: 'a', onProgress: () => undefined })).rejects.toMatchObject({ code: 'relay_unavailable' });
  });

  it('falls back to fetch (one final callback) when XMLHttpRequest is missing', async () => {
    vi.stubGlobal('XMLHttpRequest', undefined);
    const f = vi.fn(async () => new Response(JSON.stringify({ id: 'n' }), { status: 200 }));
    const client = createFetchRelayClient({ relayUrl: 'http://r.test', getToken: async () => 'T', fetch: f as unknown as typeof fetch });
    const seen: Array<[number, number]> = [];
    await client.upload({ data: new Uint8Array(3), fileName: 'a', onProgress: (s, t) => seen.push([s, t]) });
    expect(seen).toEqual([[0, 3], [3, 3]]);
  });
});

describe('realtime hub', () => {
  it('joins the private user channel + db channel and routes events', async () => {
    const fake = fakeSupabase();
    const hub = createRealtimeHub(fake.client, async () => 'user-1');
    const agui: unknown[] = [];
    const changes: DbChange[] = [];
    const subscribed: boolean[] = [];
    hub.addListener({ onAgui: (p) => agui.push(p), onDbChange: (c) => changes.push(c), onSubscribed: (i) => subscribed.push(i.reconnect) });
    await hub.start();
    expect(fake.setAuth).toHaveBeenCalled();
    const [bc, db] = fake.channels;
    expect(bc?.topic).toBe('user:user-1');
    expect(bc?.config).toEqual({ config: { private: true } });
    expect(bc?.handlers[0]).toMatchObject({ type: 'broadcast', filter: { event: 'agui' } });
    expect(db?.topic).toBe('db:user-1');
    // user_id filter on insert/update, none on delete
    const todoHandlers = db!.handlers.filter((h) => h.filter.table === 'todos');
    expect(todoHandlers.map((h) => [h.filter.event, h.filter.filter])).toEqual([
      ['INSERT', 'user_id=eq.user-1'],
      ['UPDATE', 'user_id=eq.user-1'],
      ['DELETE', undefined],
    ]);
    // the 저장소 tables are watched too, and their events carry the table name
    const storageHandlers = db!.handlers.filter((h) => h.filter.table === 'storage_files' || h.filter.table === 'storage_folders');
    expect(storageHandlers).toHaveLength(6);
    storageHandlers.find((h) => h.filter.table === 'storage_files')!.cb({ eventType: 'INSERT', new: { id: 2 }, old: {} });
    expect(hub.status).toBe('connecting');
    fake.subscribeAll();
    expect(hub.status).toBe('connected');
    expect(subscribed).toEqual([false]);

    bc!.handlers[0]!.cb({ payload: { runId: 'r', seq: 0 } });
    expect(agui).toEqual([{ runId: 'r', seq: 0 }]);
    todoHandlers[0]!.cb({ eventType: 'INSERT', new: { id: 1 }, old: {} });
    expect(changes).toEqual([
      { table: 'storage_files', eventType: 'INSERT', new: { id: 2 }, old: null },
      { table: 'todos', eventType: 'INSERT', new: { id: 1 }, old: null },
    ]);

    await hub.stop();
    expect(fake.removed).toHaveLength(2);
    expect(hub.status).toBe('closed');
  });

  it('rebuilds channels with backoff after a channel error and reports a reconnect', async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeSupabase();
      const hub = createRealtimeHub(fake.client, async () => 'user-1', { retryBaseMs: 100 });
      const subscribed: boolean[] = [];
      hub.addListener({ onSubscribed: (i) => subscribed.push(i.reconnect) });
      await hub.start();
      fake.subscribeAll();
      expect(subscribed).toEqual([false]);
      fake.channels[0]!.statusCb?.('CHANNEL_ERROR');
      expect(hub.status).toBe('reconnecting');
      await vi.advanceTimersByTimeAsync(100);
      expect(fake.removed.length).toBe(2);
      expect(fake.channels.length).toBe(4);
      for (const c of fake.channels.slice(2)) c.statusCb?.('SUBSCRIBED');
      expect(subscribed).toEqual([false, true]);
      expect(hub.status).toBe('connected');
      await hub.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('storage quota and device errors', () => {
  it('a full relay surfaces as quota_exceeded with its own text', async () => {
    const full: RelayClient = {
      upload: async () => Promise.reject({ code: 'quota_exceeded', status: 507, message: 'full' }),
      download: async () => new Uint8Array(),
      ack: async () => undefined,
    };
    const e = await createFilesApi(makeCtx(fakeSupabase(), { relay: full }))
      .send({ data: new Uint8Array(1), fileName: 'a' })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TarryError);
    expect(e).toMatchObject({ code: 'quota_exceeded' });
    expect(describeError(e, 'ko')).toBe('보관 용량 1GB를 다 썼어요. 파일을 지우면 다시 올릴 수 있어요');
  });
  it('has text for the device limit and a signed-out device', () => {
    for (const code of ['device_limit_reached', 'device_revoked'] as const) {
      expect(describeError(new TarryError(code), 'ko')).not.toBe(describeError(new TarryError('unknown'), 'ko'));
    }
  });
});

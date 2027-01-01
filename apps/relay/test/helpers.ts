import { env, exports } from 'cloudflare:workers';
import { vi } from 'vitest';
import type { FileTransferRow, MemoryBackupRow } from '../src/supabase.js';
import { signRelayToken } from '../src/token.js';

export const BASE = 'https://relay.test';
export const uuid = (): string => crypto.randomUUID();

export interface Principal {
  userId: string;
  deviceId: string;
}
export const principal = (userId: string = uuid(), deviceId: string = uuid()): Principal => ({ userId, deviceId });

export function tokenFor(p: Principal, expOffsetSeconds = 3600): Promise<string> {
  return signRelayToken(
    { user_id: p.userId, device_id: p.deviceId, exp: Math.floor(Date.now() / 1000) + expOffsetSeconds },
    env.RELAY_HMAC_SECRET,
  );
}

export interface CallOptions {
  method?: string;
  token?: string | null;
  body?: Uint8Array | ReadableStream | string | null;
  headers?: Record<string, string>;
  contentLength?: number | null;
}

/** Calls the Worker in-process. Bytes bodies get an explicit Content-Length like a real client. */
export async function call(path: string, opts: CallOptions = {}): Promise<Response> {
  const headers = new Headers(opts.headers);
  if (opts.token) headers.set('authorization', `Bearer ${opts.token}`);
  const body = opts.body ?? null;
  if (opts.contentLength !== null && opts.contentLength !== undefined) {
    headers.set('content-length', String(opts.contentLength));
  } else if (body instanceof Uint8Array) {
    headers.set('content-length', String(body.length));
  } else if (typeof body === 'string') {
    headers.set('content-length', String(new TextEncoder().encode(body).length));
  }
  const init: RequestInit = { method: opts.method ?? (body ? 'POST' : 'GET'), headers };
  if (body) init.body = body as BodyInit;
  if (body instanceof ReadableStream) (init as { duplex?: string }).duplex = 'half';
  return exports.default.fetch(new Request(BASE + path, init));
}

export const bytes = (n: number, seed = 7): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 31 + seed) & 0xff;
  return out;
};

export async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

/** In-memory stand-in for Supabase PostgREST, installed over global fetch. */
export class FakeSupabase {
  devices = new Map<string, string[]>();
  /** 보관소 rows, and transfer ids a memo message still attaches. */
  storageFiles: Array<{ userId: string; transferId: string }> = [];
  memoAttachments = new Set<string>();
  /** The id lists `unreferenced_transfers` was asked about. */
  ownerChecks: string[][] = [];
  fileTransfers = new Map<string, FileTransferRow>();
  fileTransferWrites: FileTransferRow[] = [];
  backups = new Map<string, MemoryBackupRow>();
  backupDeletes: Array<{ userId: string; ids: string[] }> = [];
  /** Fail the next N requests whose "METHOD path" contains `match` with `status`. */
  failures: Array<{ match: string; status: number; remaining: number }> = [];
  requests: Array<{ method: string; url: string; authorization: string | null }> = [];

  install(): void {
    const real = globalThis.fetch.bind(globalThis);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const req = new Request(input as RequestInfo, init);
      const url = new URL(req.url);
      if (url.origin !== env.SUPABASE_URL) return real(input as RequestInfo, init);
      return this.handle(req, url);
    });
  }

  private async handle(req: Request, url: URL): Promise<Response> {
    const label = `${req.method} ${url.pathname}${url.search}`;
    this.requests.push({ method: req.method, url: url.pathname + url.search, authorization: req.headers.get('authorization') });
    const failure = this.failures.find((f) => label.includes(f.match) && f.remaining > 0);
    if (failure) {
      failure.remaining--;
      return new Response(JSON.stringify({ message: 'injected failure' }), { status: failure.status });
    }
    const table = url.pathname.replace('/rest/v1/', '');
    const eq = (column: string) => url.searchParams.get(column)?.replace(/^eq\./, '') ?? '';
    if (req.method === 'POST' && table === 'rpc/unreferenced_transfers') {
      const { p_ids } = (await req.json()) as { p_ids: string[] };
      this.ownerChecks.push(p_ids);
      const used = new Set([...this.storageFiles.map((f) => f.transferId), ...this.memoAttachments]);
      return Response.json(p_ids.filter((id) => !used.has(id)));
    }
    if (req.method === 'GET' && table === 'storage_files') {
      const found = this.storageFiles.filter((f) => f.userId === eq('user_id') && f.transferId === eq('transfer_id'));
      return Response.json(found.map(() => ({ id: uuid() })));
    }
    if (req.method === 'GET' && table === 'file_transfers') {
      const row = this.fileTransfers.get(eq('id'));
      const visible = row && (!url.searchParams.has('user_id') || row.user_id === eq('user_id'));
      return Response.json(visible ? [{ user_id: row.user_id, size: row.size, created_at: row.created_at }] : []);
    }
    if (req.method === 'GET' && table === 'devices') {
      const userId = /user_id=eq\.([^&]+)/.exec(url.search)?.[1] ?? '';
      return Response.json((this.devices.get(userId) ?? []).map((id) => ({ id })));
    }
    if (req.method === 'POST' && table === 'file_transfers') {
      const row = (await req.json()) as FileTransferRow;
      if (req.headers.get('prefer')?.includes('ignore-duplicates') && this.fileTransfers.has(row.id)) {
        return Response.json([], { status: 201 });
      }
      this.fileTransfers.set(row.id, row);
      this.fileTransferWrites.push(row);
      return Response.json([{ id: row.id }], { status: 201 });
    }
    if (req.method === 'PATCH' && table === 'file_transfers') {
      const row = (await req.json()) as FileTransferRow;
      const old = this.fileTransfers.get(eq('id'));
      if (!old || old.user_id !== eq('user_id')) return Response.json([]);
      this.fileTransfers.set(old.id, { ...old, ...row });
      this.fileTransferWrites.push(row);
      return Response.json([{ id: old.id }]);
    }
    if (req.method === 'POST' && table === 'memory_backups') {
      const row = (await req.json()) as MemoryBackupRow;
      this.backups.set(row.id, row);
      return new Response(null, { status: 201 });
    }
    if (req.method === 'DELETE' && table === 'memory_backups') {
      const userId = /user_id=eq\.([^&]+)/.exec(url.search)?.[1] ?? '';
      const ids = decodeURIComponent(/id=in\.\(([^)]*)\)/.exec(url.search)?.[1] ?? '').split(',').filter(Boolean);
      this.backupDeletes.push({ userId, ids });
      for (const id of ids) this.backups.delete(id);
      return new Response(null, { status: 204 });
    }
    return new Response('unexpected', { status: 500 });
  }
}

export async function waitFor<T>(fn: () => T | undefined | false | Promise<T | undefined | false>, timeout = 4000): Promise<T> {
  return vi.waitFor(async () => {
    const v = await fn();
    if (v === undefined || v === false) throw new Error('condition not met');
    return v;
  }, { timeout, interval: 20 });
}

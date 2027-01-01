/**
 * Fetch-based relay client for browsers, the Tauri webview and React Native. No Node APIs.
 *
 * Upload progress needs XMLHttpRequest (fetch cannot report it); the default transport uses XHR when
 * it exists and a progress callback is given, otherwise plain fetch. Inject `uploadTransport` to
 * replace either (tests, or an RN file-upload module that streams from disk).
 */
import {
  HEADER_FILE_NAME,
  HEADER_MIME_TYPE,
  HEADER_RETAIN,
  HEADER_TARGET_DEVICES,
  MAX_EXISTS_IDS,
  type AckResult,
  type BackupInfo,
  type FilesExistsResult,
  type RelayErrorBody,
  type RelayErrorCode,
  type TransferInfo,
  type UsageInfo,
} from './protocol.js';

export type { AckResult, BackupInfo, TransferInfo, UsageInfo } from './protocol.js';
export {
  CryptoFormatError,
  decryptBytes,
  defaultCryptoProvider,
  encryptBytes,
  generateKey,
  keyFromBase64Url,
  keyToBase64Url,
  openSealedJson,
  sealJson,
  sealedSize,
  type CryptoProvider,
} from './crypto.js';

export interface Progress {
  loaded: number;
  total: number;
}
export type ProgressCallback = (progress: Progress) => void;
export type UploadBody = Uint8Array | ArrayBuffer;

export class RelayError extends Error {
  constructor(
    readonly status: number,
    readonly code: RelayErrorCode | 'network',
    message: string,
  ) {
    super(message);
    this.name = 'RelayError';
  }
}

export interface UploadRequest {
  url: string;
  headers: Record<string, string>;
  body: UploadBody;
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
}
export interface UploadResponse {
  status: number;
  text: string;
}
export type UploadTransport = (req: UploadRequest) => Promise<UploadResponse>;

export interface RelayClientOptions {
  /** e.g. `https://relay.example.workers.dev` */
  baseUrl: string;
  /** Returns a relay token. Called with `refresh: true` after a 401 so the app can mint a new one. */
  getToken: (ctx: { refresh: boolean }) => string | Promise<string>;
  fetch?: typeof fetch;
  uploadTransport?: UploadTransport;
}

export interface UploadFileOptions {
  fileName?: string;
  mimeType?: string;
  /** Only honoured by a relay running without Supabase (local dev); otherwise resolved server-side. */
  targetDeviceIds?: string[];
  /** Keep the file on the relay until it is deleted (보관소). */
  retain?: boolean;
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
}

export interface DownloadOptions {
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
}

export interface DownloadedFile {
  data: Uint8Array;
  fileName: string | null;
  mimeType: string | null;
}

interface XhrLike {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: unknown): void;
  abort(): void;
  status: number;
  responseText: string;
  upload: { onprogress: ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
}

function toBytes(body: UploadBody): Uint8Array {
  return body instanceof Uint8Array ? body : new Uint8Array(body);
}

function createTransport(fetchImpl: typeof fetch): UploadTransport {
  return async (req) => {
    const Xhr = (globalThis as { XMLHttpRequest?: new () => XhrLike }).XMLHttpRequest;
    const bytes = toBytes(req.body);
    if (Xhr && req.onProgress) {
      const onProgress = req.onProgress;
      return new Promise<UploadResponse>((resolve, reject) => {
        // aborted before it started: an 'abort' listener added now would never fire
        if (req.signal?.aborted) return reject(new RelayError(0, 'network', 'upload aborted'));
        const xhr = new Xhr();
        xhr.open('POST', req.url);
        for (const [k, v] of Object.entries(req.headers)) xhr.setRequestHeader(k, v);
        xhr.upload.onprogress = (e) => onProgress({ loaded: e.loaded, total: e.lengthComputable ? e.total : bytes.length });
        xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
        xhr.onerror = () => reject(new RelayError(0, 'network', 'network error during upload'));
        xhr.onabort = () => reject(new RelayError(0, 'network', 'upload aborted'));
        req.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
        xhr.send(bytes);
      });
    }
    req.onProgress?.({ loaded: 0, total: bytes.length });
    let res: Response;
    try {
      res = await fetchImpl(req.url, { method: 'POST', headers: req.headers, body: bytes as BodyInit, signal: req.signal ?? null });
    } catch (err) {
      throw new RelayError(0, 'network', `network error: ${(err as Error).message}`);
    }
    const text = await res.text();
    req.onProgress?.({ loaded: bytes.length, total: bytes.length });
    return { status: res.status, text };
  };
}

function parseError(status: number, text: string): RelayError {
  try {
    const body = JSON.parse(text) as Partial<RelayErrorBody>;
    if (typeof body.error === 'string') return new RelayError(status, body.error, body.message ?? body.error);
  } catch {
    /* not JSON */
  }
  return new RelayError(status, 'internal', `relay responded ${status}`);
}

export class RelayClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly transport: UploadTransport;

  constructor(private readonly opts: RelayClientOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.transport = opts.uploadTransport ?? createTransport(this.fetchImpl);
  }

  // ---- files -----------------------------------------------------------------------------------

  /** Upload an already encrypted blob (see `encryptBytes`). Resolves with the transfer. */
  async uploadFile(data: UploadBody, opts: UploadFileOptions = {}): Promise<TransferInfo> {
    return this.sendFile('/files', data, opts);
  }

  /** Sends a 보관소 file the relay no longer has, under its old id. */
  async restoreFile(id: string, data: UploadBody, opts: UploadFileOptions = {}): Promise<TransferInfo> {
    return this.sendFile(`/files/${encodeURIComponent(id)}`, data, opts);
  }

  /** Which of these files the relay no longer has. */
  async missingFiles(ids: readonly string[]): Promise<string[]> {
    const missing: string[] = [];
    for (let i = 0; i < ids.length; i += MAX_EXISTS_IDS) {
      const res = await this.request('POST', '/files/exists', {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: ids.slice(i, i + MAX_EXISTS_IDS) }),
      });
      missing.push(...((await res.json()) as FilesExistsResult).missing);
    }
    return missing;
  }

  async usage(): Promise<UsageInfo> {
    const res = await this.request('GET', '/usage');
    return (await res.json()) as UsageInfo;
  }

  private async sendFile(path: string, data: UploadBody, opts: UploadFileOptions): Promise<TransferInfo> {
    const headers: Record<string, string> = {
      'content-type': 'application/octet-stream',
      'content-length': String(toBytes(data).length),
    };
    if (opts.fileName) headers[HEADER_FILE_NAME] = encodeURIComponent(opts.fileName);
    if (opts.mimeType) headers[HEADER_MIME_TYPE] = opts.mimeType;
    if (opts.targetDeviceIds?.length) headers[HEADER_TARGET_DEVICES] = opts.targetDeviceIds.join(',');
    if (opts.retain) headers[HEADER_RETAIN] = '1';
    return this.upload<TransferInfo>(path, data, headers, opts);
  }

  /** Downloads the blob. Decrypt it with `decryptBytes` afterwards. */
  async downloadFile(id: string, opts: DownloadOptions = {}): Promise<DownloadedFile> {
    const res = await this.request('GET', `/files/${encodeURIComponent(id)}`, { signal: opts.signal });
    const data = await readBody(res, opts.onProgress);
    const name = res.headers.get(HEADER_FILE_NAME);
    return {
      data,
      fileName: name ? safeDecode(name) : null,
      mimeType: res.headers.get(HEADER_MIME_TYPE),
    };
  }

  /** Confirm that THIS device (the token's device) stored the file locally. */
  async ackFile(id: string): Promise<AckResult> {
    const res = await this.request('POST', `/files/${encodeURIComponent(id)}/ack`);
    return (await res.json()) as AckResult;
  }

  /** Deletes the blob now (the user removed the file). Throws RelayError 404 when the relay never had it. */
  async deleteFile(id: string): Promise<void> {
    const res = await this.request('DELETE', `/files/${encodeURIComponent(id)}`);
    await res.body?.cancel();
  }

  // ---- memory backups --------------------------------------------------------------------------

  async uploadBackup(data: UploadBody, opts: { onProgress?: ProgressCallback; signal?: AbortSignal } = {}): Promise<BackupInfo> {
    const headers = { 'content-type': 'application/octet-stream', 'content-length': String(toBytes(data).length) };
    return this.upload<BackupInfo>('/backups', data, headers, opts);
  }

  /** Newest first. */
  async listBackups(): Promise<BackupInfo[]> {
    const res = await this.request('GET', '/backups');
    return ((await res.json()) as { backups: BackupInfo[] }).backups;
  }

  async downloadBackup(id: string, opts: DownloadOptions = {}): Promise<Uint8Array> {
    const res = await this.request('GET', `/backups/${encodeURIComponent(id)}`, { signal: opts.signal });
    return readBody(res, opts.onProgress);
  }

  async deleteBackup(id: string): Promise<void> {
    const res = await this.request('DELETE', `/backups/${encodeURIComponent(id)}`);
    await res.body?.cancel();
  }

  // ---- plumbing --------------------------------------------------------------------------------

  private async token(refresh: boolean): Promise<string> {
    return this.opts.getToken({ refresh });
  }

  private async upload<T>(
    path: string,
    body: UploadBody,
    headers: Record<string, string>,
    opts: { onProgress?: ProgressCallback; signal?: AbortSignal },
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.transport({
        url: this.base + path,
        headers: { ...headers, authorization: `Bearer ${await this.token(attempt > 0)}` },
        body,
        ...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      if (res.status === 401 && attempt === 0) continue;
      if (res.status < 200 || res.status >= 300) throw parseError(res.status, res.text);
      return JSON.parse(res.text) as T;
    }
  }

  private async request(
    method: string,
    path: string,
    init: { signal?: AbortSignal | undefined; headers?: Record<string, string>; body?: string } = {},
  ): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(this.base + path, {
          method,
          headers: { ...init.headers, authorization: `Bearer ${await this.token(attempt > 0)}` },
          ...(init.body === undefined ? {} : { body: init.body }),
          signal: init.signal ?? null,
        });
      } catch (err) {
        throw new RelayError(0, 'network', `network error: ${(err as Error).message}`);
      }
      if (res.status === 401 && attempt === 0) {
        await res.body?.cancel();
        continue;
      }
      if (!res.ok) throw parseError(res.status, await res.text());
      return res;
    }
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function readBody(res: Response, onProgress?: ProgressCallback): Promise<Uint8Array> {
  const total = Number(res.headers.get('content-length') ?? 0);
  if (!onProgress || !res.body) {
    const data = new Uint8Array(await res.arrayBuffer());
    onProgress?.({ loaded: data.length, total: data.length });
    return data;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    onProgress({ loaded, total: total || loaded });
  }
  const out = new Uint8Array(loaded);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

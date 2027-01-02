import type { FileTransfer } from '@tarry/shared';
import { TarryError, toTarryError, unwrapMaybe } from './errors.js';
import type { BinaryLike, ClientContext, RelayClient, RelayUploadInput, UploadProgressCallback } from './types.js';
import { allRows } from './util.js';

/** FILE-7 */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

export interface SendFileInput {
  data: BinaryLike;
  fileName: string;
  mimeType?: string;
  /** Keep the file downloadable until the relay's 48 h TTL (보관소), instead of deleting it once all devices got it. */
  retain?: boolean;
  /** Optional upload progress `(sentBytes, totalBytes)`. */
  onProgress?: UploadProgressCallback;
  /** Aborting it cancels the upload; `send` then rejects. The caller knows it was a cancel from its own signal. */
  signal?: AbortSignal;
}

export interface FileReceipt {
  transferId: string;
  /** Devices that have not acknowledged yet (empty once expired). */
  pendingDeviceIds: string[];
  /** FILE-5: not received within 48 h. */
  expired: boolean;
  /** Milliseconds until the relay deletes the file (0 when expired). */
  expiresInMs: number;
}

export interface FilesApi {
  /** FILE-1/7: uploads through the injected RelayClient; returns the transfer id to attach to a chat message. */
  send(input: SendFileInput): Promise<{ transferId: string }>;
  /** Downloads a transfer and acknowledges it for this device (FILE-2). */
  receive(transferId: string): Promise<Uint8Array>;
  /** `file_transfers` row (mirrored by the relay worker). */
  getTransfer(transferId: string): Promise<FileTransfer | null>;
  listTransfers(): Promise<FileTransfer[]>;
}

export function receiptOf(t: FileTransfer, now: number = Date.now()): FileReceipt {
  const exp = Date.parse(t.expires_at);
  const expired = exp <= now;
  return {
    transferId: t.id,
    pendingDeviceIds: expired ? [] : t.target_device_ids.filter((d) => !t.acked_device_ids.includes(d)),
    expired,
    expiresInMs: Math.max(0, exp - now),
  };
}

function sizeOf(data: BinaryLike): number {
  if (data instanceof Uint8Array) return data.byteLength;
  if (data instanceof ArrayBuffer) return data.byteLength;
  return data.size;
}

export function createFilesApi(ctx: ClientContext): FilesApi {
  const relay = (): RelayClient => {
    if (!ctx.relay) throw new TarryError('relay_unavailable', 'no relay client configured');
    return ctx.relay;
  };

  return {
    async send(input) {
      if (sizeOf(input.data) > MAX_FILE_BYTES) throw new TarryError('file_too_large');
      const key = await ctx.keyStore.getDeviceKey();
      const upload: RelayUploadInput = {
        data: input.data,
        fileName: input.fileName,
        ...(input.mimeType ? { mimeType: input.mimeType } : {}),
        ...(input.retain ? { retain: true } : {}),
        ...(key?.deviceId ? { uploaderDeviceId: key.deviceId } : {}),
        ...(input.onProgress ? { onProgress: input.onProgress } : {}),
        ...(input.signal ? { signal: input.signal } : {}),
      };
      try {
        const { id } = await relay().upload(upload);
        return { transferId: id };
      } catch (e) {
        throw e instanceof TarryError ? e : toTarryError(e);
      }
    },

    async receive(transferId) {
      const r = relay();
      const key = await ctx.keyStore.getDeviceKey();
      if (!key?.deviceId) throw new TarryError('device_not_registered');
      const bytes = await r.download(transferId);
      await r.ack(transferId, key.deviceId);
      return bytes;
    },

    async getTransfer(transferId) {
      const res = await ctx.supabase.from('file_transfers').select('*').eq('id', transferId).maybeSingle();
      return unwrapMaybe(res) as unknown as FileTransfer | null;
    },

    async listTransfers() {
      return allRows<FileTransfer>((from, to) =>
        ctx.supabase.from('file_transfers').select('*').order('created_at', { ascending: false }).order('id').range(from, to),
      );
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Minimal fetch relay (docs/ARCHITECTURE.md "File relay"). Replace with the real relay client when it ships:
// that one adds client-side AES-GCM encryption (FILE-6), which this fallback does NOT do.
// ---------------------------------------------------------------------------------------------------------------

export interface FetchRelayOptions {
  relayUrl: string;
  /** Returns a relay bearer token (edge function `relay-token`). */
  getToken: () => Promise<string>;
  fetch?: typeof fetch;
}

export function createFetchRelayClient(opts: FetchRelayOptions): RelayClient {
  const f = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const base = opts.relayUrl.replace(/\/+$/, '');

  async function call(path: string, init: RequestInit & { headers?: Record<string, string> }): Promise<Response> {
    const token = await opts.getToken();
    const res = await f(`${base}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new TarryError('relay_unavailable', `relay ${path} -> ${res.status}`);
    return res;
  }

  return {
    async upload({ data, fileName, mimeType, uploaderDeviceId, onProgress }) {
      const body =
        data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(await data.arrayBuffer());
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(fileName),
        ...(mimeType ? { 'X-File-Type': mimeType } : {}),
        ...(uploaderDeviceId ? { 'X-Device-Id': uploaderDeviceId } : {}),
      };
      let text: string;
      if (onProgress && typeof XMLHttpRequest !== 'undefined') {
        // fetch cannot report upload progress; XHR can
        text = await xhrUpload(`${base}/files`, await opts.getToken(), headers, body, onProgress);
      } else {
        onProgress?.(0, body.byteLength);
        const res = await call('/files', { method: 'POST', body: body as BodyInit, headers });
        text = await res.text();
        onProgress?.(body.byteLength, body.byteLength);
      }
      let id: unknown;
      try {
        id = (JSON.parse(text) as { id?: unknown }).id;
      } catch {
        id = undefined;
      }
      if (typeof id !== 'string') throw new TarryError('relay_unavailable', 'relay returned no transfer id');
      return { id };
    },

    async download(transferId) {
      const res = await call(`/files/${encodeURIComponent(transferId)}`, { method: 'GET' });
      return new Uint8Array(await res.arrayBuffer());
    },

    async ack(transferId, deviceId) {
      await call(`/files/${encodeURIComponent(transferId)}/ack`, { method: 'POST', headers: { 'X-Device-Id': deviceId } });
    },
  };
}

function xhrUpload(url: string, token: string, headers: Record<string, string>, body: Uint8Array, onProgress: UploadProgressCallback): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    for (const [k, v] of Object.entries({ ...headers, Authorization: `Bearer ${token}` })) xhr.setRequestHeader(k, v);
    onProgress(0, body.byteLength);
    xhr.upload.onprogress = (e) => onProgress(e.loaded, e.lengthComputable ? e.total : body.byteLength);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.responseText);
      else reject(new TarryError('relay_unavailable', `relay /files -> ${xhr.status}`));
    };
    xhr.onerror = () => reject(new TarryError('relay_unavailable', 'relay /files network error'));
    xhr.onabort = () => reject(new TarryError('relay_unavailable', 'relay /files upload aborted'));
    xhr.send(body as unknown as XMLHttpRequestBodyInit);
  });
}

/**
 * File relay glue: `@tarry/relay/client` (HTTP) + AES-GCM (FILE-6) adapted to the small `RelayClient`
 * interface `@tarry/client` expects (`upload` / `download` / `ack`).
 *
 * Encryption key: one 256-bit file key per account, kept in `auth.users.raw_user_meta_data.file_key`
 * (base64url). Every signed-in device of the account can read it from its own session, the relay and
 * R2 never see it. The first device that sends a file creates it (first write wins, then re-read).
 * Blobs that do not start with the `TRY1` magic (a device that skipped encryption) are used as is.
 */
import type { RelayClient as SdkRelayClient } from '@tarry/client';
import { RelayClient as RelayHttp, decryptBytes, encryptBytes, generateKey, keyFromBase64Url, keyToBase64Url } from '@tarry/relay/client';

export const FILE_KEY_FIELD = 'file_key';

/** What the key store needs from Supabase auth. */
export interface FileKeyAuth {
  getUserMetadata(): Promise<Record<string, unknown> | null>;
  setUserMetadata(data: Record<string, unknown>): Promise<void>;
}

export function createFileKeyProvider(auth: FileKeyAuth): () => Promise<Uint8Array> {
  let cached: Uint8Array | null = null;
  return async () => {
    if (cached) return cached;
    let meta = await auth.getUserMetadata();
    let text = typeof meta?.[FILE_KEY_FIELD] === 'string' ? (meta[FILE_KEY_FIELD] as string) : null;
    if (!text) {
      await auth.setUserMetadata({ [FILE_KEY_FIELD]: keyToBase64Url(generateKey()) });
      // another device may have won the race: whatever is stored now is the key
      meta = await auth.getUserMetadata();
      text = typeof meta?.[FILE_KEY_FIELD] === 'string' ? (meta[FILE_KEY_FIELD] as string) : null;
    }
    if (!text) throw new Error('파일 암호화 키를 만들지 못했어요');
    cached = keyFromBase64Url(text);
    return cached;
  };
}

const MAGIC = [0x54, 0x52, 0x59, 0x31]; // "TRY1"
export const looksEncrypted = (b: Uint8Array): boolean => b.length >= 4 && MAGIC.every((m, i) => b[i] === m);

export interface EncryptedRelayOptions {
  baseUrl: string;
  /** Mints a relay token (edge function `relay-token`). */
  getToken(refresh: boolean): Promise<string>;
  getFileKey(): Promise<Uint8Array>;
  fetch?: typeof fetch;
}

export interface EncryptedRelay extends SdkRelayClient {
  /** Download + decrypt, with the original file name when the relay has it. */
  fetchFile(transferId: string): Promise<{ bytes: Uint8Array; fileName: string | null; mimeType: string | null }>;
}

export function createEncryptedRelay(opts: EncryptedRelayOptions): EncryptedRelay {
  const http = new RelayHttp({
    baseUrl: opts.baseUrl,
    getToken: ({ refresh }) => opts.getToken(refresh),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });

  async function fetchFile(transferId: string) {
    const f = await http.downloadFile(transferId);
    const bytes = looksEncrypted(f.data) ? await decryptBytes(await opts.getFileKey(), f.data) : f.data;
    return { bytes, fileName: f.fileName, mimeType: f.mimeType };
  }

  return {
    fetchFile,
    async upload({ data, fileName, mimeType }) {
      const plain =
        data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(await data.arrayBuffer());
      const blob = await encryptBytes(await opts.getFileKey(), plain);
      const info = await http.uploadFile(blob, { fileName, ...(mimeType ? { mimeType } : {}) });
      return { id: info.id };
    },
    async download(transferId) {
      return (await fetchFile(transferId)).bytes;
    },
    async ack(transferId) {
      // the relay acknowledges for the device named in our relay token
      await http.ackFile(transferId);
    },
  };
}

/**
 * File relay glue: `@tarry/relay/client` (HTTP) + AES-GCM (FILE-6) adapted to the `RelayClient`
 * interface `@tarry/client` expects.
 *
 * Encryption key: one 256-bit file key per account, kept in `auth.users.raw_user_meta_data.file_key`
 * (base64url). Every signed-in device of the account can read it from its own session, the relay and
 * R2 never see it. The first device that sends a file creates it (first write wins, then re-read).
 * Blobs that do not start with the `TRY1` magic (a device that skipped encryption) are used as is.
 */
import { t as tr } from '../../i18n';
import { receiving } from '../../lib/receiving';
import type { RelayClient as SdkRelayClient, RelayUploadInput } from '@tarry/client';
import { RelayClient as RelayHttp, decryptBytes, encryptBytes, generateKey, keyFromBase64Url, keyToBase64Url } from '@tarry/relay/client';

export const FILE_KEY_FIELD = 'file_key';

/** What the caller already knows about the file, for the "receiving" pill (the relay only tells it later). */
export interface FetchHint {
  name?: string;
  size?: number;
  /** A background copy: no "receiving" pill. */
  quiet?: boolean;
}

/** What the key store needs from Supabase auth. */
export interface FileKeyAuth {
  /** Id of the signed-in user, from the local session (no network). Throws when nobody is signed in. */
  userId(): Promise<string>;
  /**
   * Fresh metadata of the signed-in user. It must throw when the user cannot be read (offline, server error):
   * "this account has no key yet" and "could not ask" are different answers, and only the first may create a key.
   */
  getUserMetadata(): Promise<Record<string, unknown> | null>;
  setUserMetadata(data: Record<string, unknown>): Promise<void>;
}

export function createFileKeyProvider(auth: FileKeyAuth): () => Promise<Uint8Array> {
  // remembered per user id: the next account that signs in on this PC never gets the previous one's key
  let cached: { userId: string; key: Uint8Array } | null = null;
  let pending: { userId: string; key: Promise<Uint8Array> } | null = null;
  const load = async (): Promise<Uint8Array> => {
    let meta = await auth.getUserMetadata();
    let text = typeof meta?.[FILE_KEY_FIELD] === 'string' ? (meta[FILE_KEY_FIELD] as string) : null;
    if (!text) {
      await auth.setUserMetadata({ [FILE_KEY_FIELD]: keyToBase64Url(generateKey()) });
      // another device may have won the race: whatever is stored now is the key
      meta = await auth.getUserMetadata();
      text = typeof meta?.[FILE_KEY_FIELD] === 'string' ? (meta[FILE_KEY_FIELD] as string) : null;
    }
    if (!text) throw new Error(tr('relay.keyFailed'));
    return keyFromBase64Url(text);
  };
  return async () => {
    const userId = await auth.userId();
    if (cached?.userId === userId) return cached.key;
    // callers that arrive together share one lookup, so a first-time key is created once
    if (pending?.userId !== userId) {
      const mine = { userId, key: load() };
      pending = mine;
      const clear = () => {
        if (pending === mine) pending = null;
      };
      mine.key.then((key) => {
        cached = { userId, key };
        clear();
      }, clear);
    }
    return pending.key;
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

export interface EncryptedRelay extends Required<SdkRelayClient> {
  /** Download + decrypt, with the original file name when the relay has it. */
  fetchFile(transferId: string, hint?: FetchHint): Promise<{ bytes: Uint8Array; fileName: string | null; mimeType: string | null }>;
  /** Deletes the blob now. Rejects with `status` 404 when the relay no longer knows the transfer. */
  deleteFile(transferId: string): Promise<void>;
}

export function createEncryptedRelay(opts: EncryptedRelayOptions): EncryptedRelay {
  const http = new RelayHttp({
    baseUrl: opts.baseUrl,
    getToken: ({ refresh }) => opts.getToken(refresh),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });

  async function fetchFile(transferId: string, hint: FetchHint = {}) {
    // listed for as long as the fetch runs: a slow one shows up as the "receiving" pill with its progress
    if (!hint.quiet) receiving.start(transferId, hint.name ?? '', hint.size ?? 0);
    try {
      // progress of a transfer the pill does not list is ignored
      const f = await http.downloadFile(transferId, { onProgress: ({ loaded, total }) => receiving.progress(transferId, loaded, total) });
      const bytes = looksEncrypted(f.data) ? await decryptBytes(await opts.getFileKey(), f.data) : f.data;
      return { bytes, fileName: f.fileName, mimeType: f.mimeType };
    } finally {
      receiving.end(transferId);
    }
  }

  async function seal(data: RelayUploadInput['data']): Promise<Uint8Array> {
    const plain =
      data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(await data.arrayBuffer());
    return encryptBytes(await opts.getFileKey(), plain);
  }

  const uploadOptions = ({ fileName, mimeType, retain, onProgress, signal }: RelayUploadInput) => ({
    fileName,
    ...(mimeType ? { mimeType } : {}),
    ...(retain ? { retain: true } : {}),
    // sent/total of the encrypted blob (a few bytes larger than the file)
    ...(onProgress ? { onProgress: ({ loaded, total }: { loaded: number; total: number }) => onProgress(loaded, total) } : {}),
    ...(signal ? { signal } : {}),
  });

  return {
    fetchFile,
    deleteFile: (transferId) => http.deleteFile(transferId),
    upload: async (input) => {
      const info = await http.uploadFile(await seal(input.data), uploadOptions(input));
      return { id: info.id };
    },
    async restore(transferId, input) {
      const info = await http.restoreFile(transferId, await seal(input.data), uploadOptions(input));
      return { id: info.id };
    },
    remove: (transferId) => http.deleteFile(transferId),
    missing: (transferIds) => http.missingFiles(transferIds),
    async usage() {
      const u = await http.usage();
      return { usedBytes: u.used_bytes, quotaBytes: u.quota_bytes };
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

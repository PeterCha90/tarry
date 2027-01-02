import 'react-native-get-random-values';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { RelayClient as ClientRelay, RelayUploadInput } from '@tarry/client';
import { RelayClient, decryptBytes, encryptBytes, generateKey, keyFromBase64Url, keyToBase64Url } from '@tarry/relay/client';
import type { FileTransfer } from '@tarry/shared';
import { receiving } from './receiving';
import { createReactNativeCryptoProvider } from './rnCrypto';
import { t } from '@/i18n';

const MAGIC = [0x54, 0x52, 0x59, 0x31]; // "TRY1", see @tarry/relay crypto

export const RECEIVED_DIR_NAME = 'Tarry';

const provider = createReactNativeCryptoProvider();

/** Field of `auth.users.raw_user_meta_data` holding the account file key. Must match the PC app. */
export const FILE_KEY_FIELD = 'file_key';

/** What the file key needs from Supabase auth. */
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

export type FileKeyProvider = () => Promise<Uint8Array>;

/**
 * File encryption key (FILE-6): one AES-256 key per account, kept in the user metadata (base64url), the same
 * scheme as the PC app (`apps/pc/src/data/live/relay.ts`). Every signed-in device of the account reads it from
 * its own session, so a file sent from the PC opens here and the other way round. The relay never sees it.
 * The first device that needs the key creates it; whatever is stored after that write is the key.
 */
export function createAccountFileKey(auth: FileKeyAuth): FileKeyProvider {
  // The key belongs to an account, not to the app process: it is remembered per user id, so the next account
  // that signs in on this phone never gets the previous one's key.
  let cached: { userId: string; key: Uint8Array } | null = null;
  let pending: { userId: string; key: Promise<Uint8Array> } | null = null;
  const read = async (): Promise<string | null> => {
    const meta = await auth.getUserMetadata();
    const v = meta?.[FILE_KEY_FIELD];
    return typeof v === 'string' && v ? v : null;
  };
  const load = async (): Promise<Uint8Array> => {
    let text = await read();
    if (!text) {
      await auth.setUserMetadata({ [FILE_KEY_FIELD]: keyToBase64Url(generateKey({ provider })) });
      text = await read();
    }
    if (!text) throw new Error(t('errors.fileKey'));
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

export interface RelayFilesOptions {
  baseUrl: string;
  /** Relay token from the `relay-token` edge function. */
  getToken: (ctx: { refresh: boolean }) => Promise<string>;
  /** Account file key, see `createAccountFileKey`. */
  getFileKey: FileKeyProvider;
  fetch?: typeof fetch;
}

const toBytes = async (data: RelayUploadInput['data']): Promise<Uint8Array> => {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(await data.arrayBuffer());
};

/** The `@tarry/client` RelayClient port, backed by `@tarry/relay/client` with client-side AES-GCM. */
export function createRelayFiles(options: RelayFilesOptions): { relay: ClientRelay; raw: RelayClient } {
  const raw = new RelayClient({ baseUrl: options.baseUrl, getToken: options.getToken, ...(options.fetch ? { fetch: options.fetch } : {}) });
  /** Client-side encryption of everything that goes up. */
  const seal = async (data: RelayUploadInput['data'], signal: AbortSignal | undefined): Promise<Uint8Array> => {
    const key = await options.getFileKey();
    const sealed = await encryptBytes(key, await toBytes(data), { provider });
    // a cancel during encryption must not start the upload
    if (signal?.aborted) throw new Error('aborted');
    return sealed;
  };
  const relay: ClientRelay = {
    async upload({ data, fileName, mimeType, retain, signal }) {
      const sealed = await seal(data, signal);
      const info = await raw.uploadFile(sealed, { fileName, ...(mimeType ? { mimeType } : {}), ...(retain ? { retain: true } : {}), ...(signal ? { signal } : {}) });
      return { id: info.id };
    },
    async download(transferId) {
      const { data } = await raw.downloadFile(transferId);
      return decryptIfEncrypted(data, options.getFileKey);
    },
    async ack(transferId) {
      await raw.ackFile(transferId);
    },
    async remove(transferId) {
      try {
        await raw.deleteFile(transferId);
      } catch (e) {
        const status = (e as { status?: number } | null)?.status;
        if (status !== 404 && status !== 410) throw e; // already gone is fine
      }
    },
    missing: (transferIds) => raw.missingFiles(transferIds),
    async restore(transferId, { data, fileName, mimeType, retain, signal }) {
      const sealed = await seal(data, signal);
      const info = await raw.restoreFile(transferId, sealed, { fileName, ...(mimeType ? { mimeType } : {}), ...(retain ? { retain: true } : {}), ...(signal ? { signal } : {}) });
      return { id: info.id };
    },
    async usage() {
      const u = await raw.usage();
      return { usedBytes: u.used_bytes, quotaBytes: u.quota_bytes };
    },
  };
  return { relay, raw };
}

const isEncrypted = (data: Uint8Array): boolean => data.length > 4 && MAGIC.every((b, i) => data[i] === b);

async function decryptIfEncrypted(data: Uint8Array, getFileKey: FileKeyProvider): Promise<Uint8Array> {
  if (isEncrypted(data)) return decryptBytes(await getFileKey(), data, { provider });
  return data; // a sender without client-side encryption (FILE-6 is a recommendation)
}

export function safeFileName(name: string | null | undefined, fallback: string): string {
  const cleaned = (name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 120) : fallback;
}

export interface ReceivedFile {
  transferId: string;
  name: string;
  uri: string;
  size: number;
}

/** Reads a local file picked by the user (file:// uri). */
export async function readLocalFile(uri: string): Promise<Uint8Array> {
  return new File(uri).bytes();
}

/**
 * Writes bytes to `Documents/Tarry/<id8>-<name>`, the place every opener looks in. Also used for files this phone
 * uploads itself: the relay never sends a device its own upload back, so this copy saves a download, and is what
 * goes up again if the server ever loses the file.
 */
export function writeReceivedFile(transferId: string, name: string, bytes: Uint8Array): File {
  const dir = new Directory(Paths.document, RECEIVED_DIR_NAME);
  if (!dir.exists) dir.create({ intermediates: true });
  const file = new File(dir, `${transferId.slice(0, 8)}-${safeFileName(name, `file-${transferId.slice(0, 8)}`)}`);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  return file;
}

/**
 * FILE-2: downloads one transfer, stores it in the app documents folder (`Documents/Tarry/<id8>-<name>`) and only then
 * acknowledges it, so the relay never deletes a file this device failed to save.
 */
export async function receiveTransfer(raw: RelayClient, transfer: FileTransfer, getFileKey: FileKeyProvider): Promise<ReceivedFile> {
  // shown by `ReceivingBanner` for as long as this runs: nothing here stops the user from using the app
  receiving.start(transfer.id, transfer.file_name ?? '', transfer.size);
  try {
    const { data, fileName } = await raw.downloadFile(transfer.id, {
      onProgress: ({ loaded, total }) => receiving.progress(transfer.id, loaded, total),
    });
    let plain = data; // a sender without client-side encryption (FILE-6 is a recommendation)
    if (isEncrypted(data)) {
      // not being able to fetch the key (offline) is a failure to retry, not a file that cannot be opened
      const key = await getFileKey();
      try {
        plain = await decryptBytes(key, data, { provider });
      } catch {
        throw new Error('undecryptable');
      }
    }
    const name = safeFileName(fileName ?? transfer.file_name, `file-${transfer.id.slice(0, 8)}`);
    const file = writeReceivedFile(transfer.id, name, plain);
    await raw.ackFile(transfer.id);
    return { transferId: transfer.id, name, uri: file.uri, size: plain.length };
  } finally {
    receiving.end(transfer.id);
  }
}

/** Share sheet for a received file. */
export async function shareReceivedFile(uri: string): Promise<void> {
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri);
}

/** Files already stored on this phone, newest first. */
export function listReceivedFiles(): { name: string; uri: string; size: number }[] {
  const dir = new Directory(Paths.document, RECEIVED_DIR_NAME);
  if (!dir.exists) return [];
  return dir
    .list()
    .filter((f): f is File => f instanceof File)
    .map((f) => ({ name: f.name.replace(/^[0-9a-f]{8}-/, ''), uri: f.uri, size: f.size, modified: f.modificationTime ?? 0 }))
    .sort((a, b) => b.modified - a.modified)
    .map(({ name, uri, size }) => ({ name, uri, size }));
}

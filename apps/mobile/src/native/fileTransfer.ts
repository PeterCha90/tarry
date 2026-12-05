import 'react-native-get-random-values';
import * as SecureStore from 'expo-secure-store';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { RelayClient as ClientRelay, RelayUploadInput } from '@tarry/client';
import { RelayClient, decryptBytes, encryptBytes, generateKey, keyFromBase64Url, keyToBase64Url } from '@tarry/relay/client';
import type { FileTransfer } from '@tarry/shared';
import { createReactNativeCryptoProvider } from './rnCrypto';

const FILE_KEY_STORAGE_KEY = 'tarry.file.key.v1';
const MAGIC = [0x54, 0x52, 0x59, 0x31]; // "TRY1", see @tarry/relay crypto

export const RECEIVED_DIR_NAME = 'Tarry';

const provider = createReactNativeCryptoProvider();

/**
 * File encryption key (FILE-6). One random AES-256 key per install, kept in the keychain.
 * NOTE: there is no key exchange between devices yet (shared-candidate): a file encrypted on another
 * install cannot be opened here, in which case `receiveTransfer` reports `undecryptable`.
 */
export async function getFileKey(): Promise<Uint8Array> {
  const stored = await SecureStore.getItemAsync(FILE_KEY_STORAGE_KEY);
  if (stored) {
    try {
      return keyFromBase64Url(stored);
    } catch {
      // fall through and replace a corrupt value
    }
  }
  const key = generateKey({ provider });
  await SecureStore.setItemAsync(FILE_KEY_STORAGE_KEY, keyToBase64Url(key), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  return key;
}

export interface RelayFilesOptions {
  baseUrl: string;
  /** Relay token from the `relay-token` edge function. */
  getToken: (ctx: { refresh: boolean }) => Promise<string>;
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
  const relay: ClientRelay = {
    async upload({ data, fileName, mimeType }) {
      const key = await getFileKey();
      const sealed = await encryptBytes(key, await toBytes(data), { provider });
      const info = await raw.uploadFile(sealed, { fileName, ...(mimeType ? { mimeType } : {}) });
      return { id: info.id };
    },
    async download(transferId) {
      const { data } = await raw.downloadFile(transferId);
      return decryptIfEncrypted(data);
    },
    async ack(transferId) {
      await raw.ackFile(transferId);
    },
  };
  return { relay, raw };
}

async function decryptIfEncrypted(data: Uint8Array): Promise<Uint8Array> {
  if (data.length > 4 && MAGIC.every((b, i) => data[i] === b)) return decryptBytes(await getFileKey(), data, { provider });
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
 * FILE-2: downloads one transfer, stores it in the app documents folder (`Documents/Tarry/<id8>-<name>`) and only then
 * acknowledges it, so the relay never deletes a file this device failed to save.
 */
export async function receiveTransfer(raw: RelayClient, transfer: FileTransfer): Promise<ReceivedFile> {
  const { data, fileName } = await raw.downloadFile(transfer.id);
  let plain: Uint8Array;
  try {
    plain = await decryptIfEncrypted(data);
  } catch {
    throw new Error('undecryptable');
  }
  const name = safeFileName(fileName ?? transfer.file_name, `file-${transfer.id.slice(0, 8)}`);
  const dir = new Directory(Paths.document, RECEIVED_DIR_NAME);
  if (!dir.exists) dir.create({ intermediates: true });
  const file = new File(dir, `${transfer.id.slice(0, 8)}-${name}`);
  if (file.exists) file.delete();
  file.create();
  file.write(plain);
  await raw.ackFile(transfer.id);
  return { transferId: transfer.id, name, uri: file.uri, size: plain.length };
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

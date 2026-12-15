// Uploads a file to the relay the way the PC and phone apps do: AES-GCM with the account's file key (FILE-6),
// a relay token from the `relay-token` edge function, kept on the relay for the full 48 h (보관소).
import { RelayClient, encryptBytes, generateKey, keyFromBase64Url, keyToBase64Url } from '@tarry/relay/client';
import type { Sb } from '../supabase.js';

/** What the storage tool needs: put bytes on the relay, and take them back if the entry could not be made. */
export interface StorageUploader {
  upload(bytes: Uint8Array, fileName: string, mimeType: string | null): Promise<string>;
  remove(transferId: string): Promise<void>;
}

const FILE_KEY_FIELD = 'file_key';

/** The account's file key if a device has made one; never creates it. */
export async function readFileKey(sb: Sb): Promise<Uint8Array | null> {
  const text = await readKeyText(sb);
  return text ? keyFromBase64Url(text) : null;
}

async function readKeyText(sb: Sb): Promise<string | null> {
  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) throw new Error(`user not readable: ${error?.message ?? 'no user'}`);
  const v = (data.user.user_metadata as Record<string, unknown> | undefined)?.[FILE_KEY_FIELD];
  return typeof v === 'string' && v ? v : null;
}

/** The account's file key from the user's metadata; created when no device has made one yet (first write wins). */
export async function fileKey(sb: Sb): Promise<Uint8Array> {
  const read = () => readKeyText(sb);
  let text = await read();
  if (!text) {
    const { error } = await sb.auth.updateUser({ data: { [FILE_KEY_FIELD]: keyToBase64Url(generateKey()) } });
    if (error) throw new Error(`file key not saved: ${error.message}`);
    // another device may have won the race: whatever is stored now is the key
    text = await read();
  }
  if (!text) throw new Error('no file key');
  return keyFromBase64Url(text);
}

export function createRelayUploader(opts: { baseUrl: string; sb: Sb; deviceId: string; fetch?: typeof fetch }): StorageUploader {
  const http = new RelayClient({
    baseUrl: opts.baseUrl,
    async getToken() {
      const { data, error } = await opts.sb.functions.invoke('relay-token', { body: { device_id: opts.deviceId } });
      if (error) throw error;
      const token = (data as { token?: unknown } | null)?.token;
      if (typeof token !== 'string') throw new Error('relay-token returned no token');
      return token;
    },
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
  return {
    async upload(bytes, fileName, mimeType) {
      const blob = await encryptBytes(await fileKey(opts.sb), bytes);
      const info = await http.uploadFile(blob, { fileName, ...(mimeType ? { mimeType } : {}), retain: true });
      return info.id;
    },
    remove: (transferId) => http.deleteFile(transferId),
  };
}

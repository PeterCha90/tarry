import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Language } from '@tarry/shared';
import type { LanguageStore } from './language.js';

/** Typed supabase client used by every module. */
export type TarryDb = SupabaseClient<Database>;

/** Auth session storage injected by the platform (localStorage wrapper, Expo SecureStore, Tauri store...). */
export interface AuthStorage {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem(key: string): void | Promise<void>;
}

/** What the platform keeps in the OS keychain / SecureStore for this device. */
export interface DeviceKeyRecord {
  /** `devices.id` once the device is registered/claimed (null while registration is in flight). */
  deviceId: string | null;
  /** Ed25519 secret key, base64 (32 bytes). */
  secretKey: string;
  /** Ed25519 public key, base64 (32 bytes). */
  publicKey: string;
}

/** Tauri keychain / Expo SecureStore implement this later. */
export interface KeyStore {
  getDeviceKey(): Promise<DeviceKeyRecord | null>;
  setDeviceKey(record: DeviceKeyRecord): Promise<void>;
}

/** Bytes or a Blob-like (anything with arrayBuffer()). */
export type BinaryLike = Uint8Array | ArrayBuffer | { arrayBuffer(): Promise<ArrayBuffer>; size: number; type?: string };

/** Upload progress: bytes sent so far, total bytes to send. */
export type UploadProgressCallback = (sentBytes: number, totalBytes: number) => void;

export interface RelayUploadInput {
  data: BinaryLike;
  fileName: string;
  mimeType?: string;
  /** Device that uploads (so the relay can exclude it from the ACK set). */
  uploaderDeviceId?: string;
  /** Keep the file on the relay until it is deleted (보관소), not just until every device downloaded it. */
  retain?: boolean;
  /** Optional upload progress, `sentBytes` of `totalBytes` (of the blob actually sent). Ignored by relays that cannot report it. */
  onProgress?: UploadProgressCallback;
  /** Aborting it stops the upload: `upload` then rejects and nothing is left on the relay. */
  signal?: AbortSignal;
}

export interface RelayTransfer {
  /** Transfer id (= `file_transfers.id`). */
  id: string;
}

/**
 * File relay (Cloudflare worker, docs/ARCHITECTURE.md "File relay"). The real client (client-side AES-GCM
 * encryption, token handling) is built elsewhere; @tarry/client only needs this surface.
 */
export interface RelayClient {
  upload(input: RelayUploadInput): Promise<RelayTransfer>;
  download(transferId: string): Promise<Uint8Array>;
  ack(transferId: string, deviceId: string): Promise<void>;
  /** Deletes the blob now. */
  remove?(transferId: string): Promise<void>;
  /** The ids the relay no longer has. */
  missing?(transferIds: readonly string[]): Promise<string[]>;
  /** Uploads a missing blob again under the same id. */
  restore?(transferId: string, input: RelayUploadInput): Promise<RelayTransfer>;
  usage?(): Promise<StorageUsage>;
}

export interface StorageUsage {
  usedBytes: number;
  quotaBytes: number;
}

/** Everything a module needs from the client. */
export interface ClientContext {
  supabase: TarryDb;
  keyStore: KeyStore;
  relay: RelayClient | null;
  relayUrl: string;
  /** Current user id (from the local session, no network). Throws TarryError('not_authenticated'). */
  userId(): Promise<string>;
  newId(): string;
  now(): number;
  /** Language of the client's own user-facing text (errors, confirmations). Follows `client.language`. */
  language(): Language;
  /** The store behind `language()`; `profile.setLanguage` / `getLanguage` keep it in sync with `profiles.locale`. */
  languageStore: LanguageStore;
  /** Device language tags (navigator / expo-localization), best first. */
  deviceLocales(): readonly string[];
  /** Plumbing of `auth.startOAuth` (Google / Apple). Absent when the client was built without a project URL. */
  oauth?: OAuthSupport;
}

export interface OAuthSupport {
  /**
   * A throwaway auth client on the PKCE flow. Its code verifier lives in memory only, so a sign-in in flight never
   * touches the saved session (the main client stays on the implicit flow that the email links need).
   */
  createFlowClient(): Pick<TarryDb, 'auth'>;
  /** Whether the project has this provider switched on. `null` when that could not be read. */
  providerEnabled(provider: string): Promise<boolean | null>;
}

export type Unsubscribe = () => void;

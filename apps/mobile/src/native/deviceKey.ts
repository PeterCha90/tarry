// Must be the first import: @noble/curves needs crypto.getRandomValues in React Native.
import 'react-native-get-random-values';
import * as SecureStore from 'expo-secure-store';
import { generateKeyPair, signJob, publicKeyFromSecret, type KeyPair, type SignableJob } from '@tarry/shared';

/** Keychain / Keystore entry holding the base64 Ed25519 secret key (never leaves the device). */
export const DEVICE_KEY_STORAGE_KEY = 'tarry.device.ed25519.secret.v1';

const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

let cached: KeyPair | null = null;

/** Loads the device key, generating and persisting it on first use. */
export async function getOrCreateDeviceKey(): Promise<KeyPair> {
  if (cached) return cached;
  const existing = await SecureStore.getItemAsync(DEVICE_KEY_STORAGE_KEY, OPTIONS);
  if (existing) {
    cached = { secretKey: existing, publicKey: publicKeyFromSecret(existing) };
    return cached;
  }
  const pair = generateKeyPair();
  await SecureStore.setItemAsync(DEVICE_KEY_STORAGE_KEY, pair.secretKey, OPTIONS);
  cached = pair;
  return pair;
}

/** Public key (base64) to register as `devices.public_key`. */
export async function getDevicePublicKey(): Promise<string> {
  return (await getOrCreateDeviceKey()).publicKey;
}

/** Signs an `agent_jobs` row for the runtime to verify (`verifyJobSignature`). */
export async function signJobWithDeviceKey(job: SignableJob): Promise<string> {
  const { secretKey } = await getOrCreateDeviceKey();
  return signJob(job, secretKey);
}

/** Used on sign-out / device revoke. */
export async function clearDeviceKey(): Promise<void> {
  cached = null;
  await SecureStore.deleteItemAsync(DEVICE_KEY_STORAGE_KEY, OPTIONS);
}

/** Test helper. */
export function __resetDeviceKeyCache(): void {
  cached = null;
}

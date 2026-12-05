import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { base64ToBytes, bytesToBase64, canonicalJson, utf8Encode } from './encoding.js';

/** Hex sha256 of a string (UTF-8). Portable: pure JS. */
export function sha256Hex(input: string | Uint8Array): string {
  return bytesToHex(sha256(typeof input === 'string' ? utf8Encode(input) : input));
}

export interface SignableJob {
  id: string;
  /** Null for jobs not tied to a message (e.g. memory ops); signed as ''. */
  message_id: string | null;
  kind: string;
  payload: unknown;
}

/**
 * Canonical string signed by the client: `job.id|message_id|kind|sha256(payload)`.
 * A null `message_id` is encoded as the empty string.
 */
export function jobSignatureString(job: SignableJob): string {
  return `${job.id}|${job.message_id ?? ''}|${job.kind}|${sha256Hex(canonicalJson(job.payload))}`;
}

export interface KeyPair {
  /** base64, 32 bytes (store in Keychain / SecureStore). */
  secretKey: string;
  /** base64, 32 bytes (goes to devices.public_key). */
  publicKey: string;
}

/**
 * Generate an Ed25519 key pair. Needs `crypto.getRandomValues` (Node 24 has it;
 * React Native needs e.g. expo-crypto / react-native-get-random-values).
 */
export function generateKeyPair(): KeyPair {
  const sk = ed25519.utils.randomSecretKey();
  return { secretKey: bytesToBase64(sk), publicKey: bytesToBase64(ed25519.getPublicKey(sk)) };
}

export function publicKeyFromSecret(secretKeyB64: string): string {
  return bytesToBase64(ed25519.getPublicKey(base64ToBytes(secretKeyB64)));
}

/** Sign a message string; returns base64 signature. */
export function signMessage(message: string, secretKeyB64: string): string {
  return bytesToBase64(ed25519.sign(utf8Encode(message), base64ToBytes(secretKeyB64)));
}

/** Verify; never throws (malformed input => false). */
export function verifyMessage(message: string, signatureB64: string, publicKeyB64: string): boolean {
  try {
    return ed25519.verify(base64ToBytes(signatureB64), utf8Encode(message), base64ToBytes(publicKeyB64));
  } catch {
    return false;
  }
}

export function signJob(job: SignableJob, secretKeyB64: string): string {
  return signMessage(jobSignatureString(job), secretKeyB64);
}

export function verifyJobSignature(job: SignableJob, signatureB64: string, publicKeyB64: string): boolean {
  return verifyMessage(jobSignatureString(job), signatureB64, publicKeyB64);
}

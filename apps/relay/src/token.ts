/**
 * Relay token: `base64url(JSON claims) + "." + base64url(HMAC-SHA256(secret, base64url(JSON claims)))`.
 * Minted by the Supabase edge function `relay-token` (same format, secret RELAY_HMAC_SECRET) and
 * verified here. Uses WebCrypto only so it runs in Workers, Deno and browsers.
 */
import type { RelayClaims } from './protocol.js';

const encoder = new TextEncoder();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function hmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

export async function signRelayToken(claims: RelayClaims, secret: string): Promise<string> {
  const payload = base64UrlEncode(encoder.encode(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), encoder.encode(payload));
  return `${payload}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export type VerifyResult =
  | { ok: true; claims: RelayClaims }
  | { ok: false; reason: 'malformed' | 'bad_signature' | 'expired' | 'bad_claims' };

/**
 * Verifies signature (constant time via `crypto.subtle.verify`), then claims and expiry.
 * `nowSeconds` is injectable for tests.
 */
export async function verifyRelayToken(
  token: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<VerifyResult> {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'malformed' };
  const [payload, sigText] = parts as [string, string];
  const sig = base64UrlDecode(sigText);
  if (!sig) return { ok: false, reason: 'malformed' };

  const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), sig as BufferSource, encoder.encode(payload));
  if (!valid) return { ok: false, reason: 'bad_signature' };

  const raw = base64UrlDecode(payload);
  if (!raw) return { ok: false, reason: 'malformed' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (typeof parsed !== 'object' || parsed === null) return { ok: false, reason: 'bad_claims' };
  const c = parsed as Record<string, unknown>;
  if (!isUuid(c.user_id) || !isUuid(c.device_id) || typeof c.exp !== 'number' || !Number.isFinite(c.exp)) {
    return { ok: false, reason: 'bad_claims' };
  }
  if (c.exp <= nowSeconds) return { ok: false, reason: 'expired' };
  return {
    ok: true,
    claims: { user_id: c.user_id.toLowerCase(), device_id: c.device_id.toLowerCase(), exp: c.exp },
  };
}

/** Constant-time string equality (digest both sides so length does not leak). */
export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= (x[i] as number) ^ (y[i] as number);
  return diff === 0;
}

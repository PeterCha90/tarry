// Relay token (docs/ARCHITECTURE.md "File relay"): HMAC-SHA256 over the claims, shared secret RELAY_HMAC_SECRET.
//
// Wire format:  base64url(JSON claims) + "." + base64url(HMAC_SHA256(secret, base64url(JSON claims)))
// Claims:       { user_id: string, device_id: string, exp: number /* unix seconds */ }   (identical to apps/relay/src/token.ts)
// The relay (apps/relay) verifies the signature in constant time and rejects exp <= now.

import { fromB64Url, hmacSha256, timingSafeEqual, toB64Url } from './crypto.ts';

export const RELAY_TOKEN_TTL_SECONDS = 10 * 60;

export interface RelayClaims {
  user_id: string;
  device_id: string;
  exp: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export async function mintRelayToken(
  claims: { user_id: string; device_id: string },
  secret: string,
  nowMs = Date.now(),
  ttlSeconds = RELAY_TOKEN_TTL_SECONDS,
): Promise<{ token: string; claims: RelayClaims }> {
  const iat = Math.floor(nowMs / 1000);
  const full: RelayClaims = { user_id: claims.user_id, device_id: claims.device_id, exp: iat + ttlSeconds };
  const body = toB64Url(enc.encode(JSON.stringify(full)));
  const sig = toB64Url(await hmacSha256(secret, body));
  return { token: `${body}.${sig}`, claims: full };
}

/** Reference verifier (the relay has its own); used by tests and handy for other functions. */
export async function verifyRelayToken(token: string, secret: string, nowMs = Date.now()): Promise<RelayClaims | null> {
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const expected = await hmacSha256(secret, body);
  let given: Uint8Array;
  try {
    given = fromB64Url(sig);
  } catch {
    return null;
  }
  if (!timingSafeEqual(expected, given)) return null;
  try {
    const c = JSON.parse(dec.decode(fromB64Url(body))) as RelayClaims;
    if (typeof c.exp !== 'number' || c.exp <= Math.floor(nowMs / 1000)) return null;
    if (typeof c.user_id !== 'string' || typeof c.device_id !== 'string') return null;
    return c;
  } catch {
    return null;
  }
}

// Compact JWS signing with WebCrypto for the two push providers: APNs (ES256, the .p8 key) and Google OAuth (RS256).

const encoder = new TextEncoder();

export function base64url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? encoder.encode(input) : input;
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** PKCS#8 PEM -> DER. A key stored as a secret often has literal "\n" where the line breaks were: both forms work. */
export function pemToDer(pem: string): Uint8Array {
  const b64 = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\\n/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export type JwtAlg = 'ES256' | 'RS256';

const ALGS = {
  ES256: { import: { name: 'ECDSA', namedCurve: 'P-256' }, sign: { name: 'ECDSA', hash: 'SHA-256' } },
  RS256: { import: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, sign: { name: 'RSASSA-PKCS1-v1_5' } },
} as const;

export async function signJwt(
  alg: JwtAlg,
  privateKeyPem: string,
  header: Record<string, unknown>,
  claims: Record<string, unknown>,
): Promise<string> {
  const der = pemToDer(privateKeyPem).buffer as ArrayBuffer;
  const key = await crypto.subtle.importKey('pkcs8', der, ALGS[alg].import, false, ['sign']);
  const signingInput = `${base64url(JSON.stringify({ alg, ...header }))}.${base64url(JSON.stringify(claims))}`;
  // WebCrypto ECDSA signatures are already the raw r||s form JWS wants (not DER)
  const signature = await crypto.subtle.sign(ALGS[alg].sign, key, encoder.encode(signingInput));
  return `${signingInput}.${base64url(new Uint8Array(signature))}`;
}

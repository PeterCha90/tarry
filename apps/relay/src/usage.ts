/**
 * Per-account usage, from the sizes R2 reports. `storage_files.size` is written by clients, so it is never used.
 */
import { intVar, type Env } from './env.js';
import { HttpError, json } from './http.js';
import { QUOTA_BYTES, type RelayClaims, type UsageInfo } from './protocol.js';

/** transfer id -> bytes of every object the user has on the relay. */
export async function listUserObjects(env: Env, userId: string): Promise<Map<string, number>> {
  const prefix = `${userId}/`;
  const out = new Map<string, number>();
  let cursor: string | undefined;
  do {
    const page = await env.RELAY_BUCKET.list({ prefix, cursor });
    for (const o of page.objects) out.set(o.key.slice(prefix.length), o.size);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}

export async function usedBytes(env: Env, userId: string): Promise<number> {
  let total = 0;
  for (const size of (await listUserObjects(env, userId)).values()) total += size;
  return total;
}

const quotaBytes = (env: Env): number => intVar(env.QUOTA_BYTES, QUOTA_BYTES);

/** 507 when the user's objects plus `incoming` bytes do not fit. */
export async function assertWithinQuota(env: Env, userId: string, incoming = 0): Promise<void> {
  const quota = quotaBytes(env);
  if ((await usedBytes(env, userId)) + incoming > quota) {
    throw new HttpError(507, 'quota_exceeded', `storage quota of ${quota} bytes exceeded`);
  }
}

/** GET /usage */
export async function usageResponse(env: Env, claims: RelayClaims): Promise<Response> {
  const body: UsageInfo = { used_bytes: await usedBytes(env, claims.user_id), quota_bytes: quotaBytes(env) };
  return json(200, body);
}

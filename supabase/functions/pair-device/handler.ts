import type { Authenticate } from '../_shared/auth.ts';
import { HttpError, json, readJson, requireMethod, str, withErrors } from '../_shared/http.ts';
import { lockStatus } from '../_shared/ratelimit.ts';

export interface PairedDevice {
  id: string;
  [k: string]: unknown;
}

export interface ClaimArgs {
  code: string;
  deviceName: string;
  deviceType: 'pc' | 'mobile';
  platform: string;
  publicKey: string;
}

/** Result of the `claim_pairing_code` RPC, executed as the user (RLS / auth.uid() apply). */
export type ClaimResult = { ok: true; device: PairedDevice } | { ok: false; message: string };

export interface PairDeviceDeps {
  authenticate: Authenticate;
  /** timestamps (ms) of this user's failed claims inside the window */
  recentFailures: (userId: string, sinceMs: number) => Promise<number[]>;
  recordFailure: (userId: string, atMs: number) => Promise<void>;
  clearFailures: (userId: string) => Promise<void>;
  claim: (jwt: string, args: ClaimArgs) => Promise<ClaimResult>;
  /** binds the new device to the caller's auth session (best effort, used by force release) */
  bindSession: (jwt: string, deviceId: string) => Promise<void>;
  now?: () => number;
}

/** claim_pairing_code failures that mean "wrong / stale code" and therefore count toward the limit. */
const CODE_FAILURES: Record<string, { status: number; code: string }> = {
  invalid_pairing_code: { status: 404, code: 'invalid_pairing_code' },
  pairing_code_expired: { status: 410, code: 'pairing_code_expired' },
};
const OTHER_FAILURES: Record<string, { status: number; code: string }> = {
  core_device_unavailable: { status: 409, code: 'core_device_unavailable' },
  invalid_device_type: { status: 400, code: 'invalid_device_type' },
};

/**
 * POST { code, device_name, device_type, platform, public_key } -> { device }
 * Wraps the `claim_pairing_code` RPC with the brute-force limit from the schema notes:
 * at most 5 failed claims per user per 10 minutes, then locked for 10 minutes (429 + Retry-After).
 */
export function createHandler(deps: PairDeviceDeps) {
  return withErrors(async (req) => {
    requireMethod(req, 'POST');
    const user = await deps.authenticate(req);
    const now = deps.now?.() ?? Date.now();

    const body = await readJson(req);
    const code = str(body.code);
    const deviceName = str(body.device_name);
    const platform = str(body.platform);
    const publicKey = str(body.public_key);
    const deviceType = body.device_type === 'pc' || body.device_type === 'mobile' ? body.device_type : undefined;
    if (!code || !/^[0-9]{6}$/.test(code)) {
      // malformed codes are rejected without touching the DB, but still count (a guesser sends garbage too)
      await deps.recordFailure(user.id, now);
      throw new HttpError(400, 'invalid_code_format', '6자리 숫자 코드를 입력해주세요');
    }
    if (!deviceName || !platform || !publicKey || !deviceType) {
      throw new HttpError(400, 'invalid_request', 'device_name, device_type, platform and public_key are required');
    }

    const status = lockStatus(await deps.recentFailures(user.id, now - 10 * 60_000), now);
    if (status.locked) {
      throw new HttpError(429, 'too_many_attempts', '시도 횟수를 초과했어요. 잠시 후 다시 시도해주세요', {
        retry_after_seconds: status.retryAfterSeconds,
      }, { 'Retry-After': String(status.retryAfterSeconds) });
    }

    const res = await deps.claim(user.jwt, { code, deviceName, deviceType, platform, publicKey });
    if (!res.ok) {
      const key = Object.keys(CODE_FAILURES).find((k) => res.message.includes(k));
      if (key) {
        await deps.recordFailure(user.id, now);
        const e = CODE_FAILURES[key];
        throw new HttpError(e.status, e.code, '코드가 올바르지 않거나 만료됐어요');
      }
      const other = Object.keys(OTHER_FAILURES).find((k) => res.message.includes(k));
      if (other) throw new HttpError(OTHER_FAILURES[other].status, OTHER_FAILURES[other].code, res.message);
      throw new HttpError(400, 'claim_failed', res.message);
    }

    await deps.clearFailures(user.id).catch(() => {});
    await deps.bindSession(user.jwt, res.device.id).catch((e) => console.warn('bind_device_session failed', e));
    return json({ device: res.device });
  });
}

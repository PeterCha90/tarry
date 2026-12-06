import type { Authenticate } from '../_shared/auth.ts';
import { HttpError, json, readJson, requireMethod, str, withErrors } from '../_shared/http.ts';
import type { Broadcaster } from '../_shared/broadcast.ts';

/** Re-auth freshness (PRD 4.2): password and email OTP must both be verified within this window of the release. */
export const REAUTH_WINDOW_MS = 10 * 60_000;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MS = 10 * 60_000;

export interface Challenge {
  user_id: string;
  password_verified_at: string | null;
  otp_sent_at: string | null;
  otp_verified_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
}

export interface CoreDevice {
  id: string;
  session_id: string | null;
}

export interface ForceReleaseDeps {
  authenticate: Authenticate;
  /** true when email + password are valid (stateless check; must not leave a session behind) */
  verifyPassword: (email: string, password: string) => Promise<boolean>;
  sendOtp: (email: string) => Promise<void>;
  verifyOtp: (email: string, token: string) => Promise<boolean>;
  getChallenge: (userId: string) => Promise<Challenge | null>;
  saveChallenge: (userId: string, patch: Partial<Omit<Challenge, 'user_id'>>) => Promise<void>;
  /** deletes the challenge and returns it: a verified challenge can release exactly once */
  consumeChallenge: (userId: string) => Promise<Challenge | null>;
  findActiveCore: (userId: string) => Promise<CoreDevice | null>;
  /** revoked_at = now, is_core = false, push_token = null (same as the revoke_device RPC) */
  revokeDevice: (userId: string, deviceId: string) => Promise<void>;
  /** deletes exactly that auth session; false when nothing was deleted */
  revokeSession: (userId: string, sessionId: string) => Promise<boolean>;
  broadcast: Broadcaster;
  now?: () => number;
}

const ms = (iso: string | null): number => (iso ? Date.parse(iso) : Number.NaN);
const fresh = (iso: string | null, now: number): boolean => {
  const t = ms(iso);
  return !Number.isNaN(t) && now - t <= REAUTH_WINDOW_MS && t <= now + 5_000;
};

/**
 * Force release of a dead Core PC from another device (PRD 4.2, 8.5). Three calls, same user session:
 *   { action: "verify_password", password }  -> checks the password, emails a 6 digit code      -> { otp_sent: true }
 *   { action: "verify_otp", otp }            -> checks the emailed code                          -> { verified: true }
 *   { action: "release", core_device_id? }   -> needs both checks <= 10 min old, single use      -> { released: true }
 * Release revokes the core device row (runtimes refuse jobs, clients drop the id), deletes that device's auth session
 * when one was bound (bind_device_session), and broadcasts `core_released` on the user's channel.
 */
export function createHandler(deps: ForceReleaseDeps) {
  return withErrors(async (req) => {
    requireMethod(req, 'POST');
    const user = await deps.authenticate(req);
    if (!user.email) throw new HttpError(400, 'no_email', 'account has no email address');
    const body = await readJson(req);
    const now = deps.now?.() ?? Date.now();
    const action = str(body.action);

    if (action === 'verify_password') return await verifyPassword(deps, user.id, user.email, str(body.password), now);
    if (action === 'verify_otp') return await verifyOtp(deps, user.id, user.email, str(body.otp), now);
    if (action === 'release') return await release(deps, user.id, str(body.core_device_id), now);
    throw new HttpError(400, 'invalid_action', 'action must be verify_password, verify_otp or release');
  });
}

function assertNotLocked(c: Challenge | null, now: number): void {
  const until = ms(c?.locked_until ?? null);
  if (!Number.isNaN(until) && until > now) {
    const retry = Math.ceil((until - now) / 1000);
    throw new HttpError(429, 'too_many_attempts', '시도 횟수를 초과했어요. 잠시 후 다시 시도해주세요', {
      retry_after_seconds: retry,
    }, { 'Retry-After': String(retry) });
  }
}

/** counts a failed credential check; returns the error to throw */
async function failAttempt(deps: ForceReleaseDeps, userId: string, c: Challenge | null, now: number, code: string, msg: string) {
  const attempts = (c?.failed_attempts ?? 0) + 1;
  const lock = attempts >= MAX_FAILED_ATTEMPTS;
  await deps.saveChallenge(userId, {
    failed_attempts: lock ? 0 : attempts,
    locked_until: lock ? new Date(now + LOCK_MS).toISOString() : (c?.locked_until ?? null),
    ...(lock ? { password_verified_at: null, otp_verified_at: null } : {}),
  });
  return new HttpError(lock ? 429 : 401, lock ? 'too_many_attempts' : code, msg,
    lock ? { retry_after_seconds: LOCK_MS / 1000 } : {}, lock ? { 'Retry-After': String(LOCK_MS / 1000) } : {});
}

async function verifyPassword(deps: ForceReleaseDeps, userId: string, email: string, password: string | undefined, now: number) {
  if (!password) throw new HttpError(400, 'password_required', 'password is required');
  const c = await deps.getChallenge(userId);
  assertNotLocked(c, now);
  if (!(await deps.verifyPassword(email, password))) {
    throw await failAttempt(deps, userId, c, now, 'invalid_password', '비밀번호가 올바르지 않아요');
  }
  await deps.sendOtp(email);
  const nowIso = new Date(now).toISOString();
  await deps.saveChallenge(userId, {
    password_verified_at: nowIso,
    otp_sent_at: nowIso,
    otp_verified_at: null,
    failed_attempts: 0,
    locked_until: null,
  });
  return json({ otp_sent: true, expires_at: new Date(now + REAUTH_WINDOW_MS).toISOString() });
}

async function verifyOtp(deps: ForceReleaseDeps, userId: string, email: string, otp: string | undefined, now: number) {
  if (!otp || !/^[0-9]{6,10}$/.test(otp)) throw new HttpError(400, 'otp_required', 'enter the emailed code');
  const c = await deps.getChallenge(userId);
  assertNotLocked(c, now);
  if (!c || !fresh(c.password_verified_at, now)) {
    throw new HttpError(409, 'password_required', '먼저 비밀번호를 확인해주세요');
  }
  if (!(await deps.verifyOtp(email, otp))) {
    throw await failAttempt(deps, userId, c, now, 'invalid_otp', '인증 코드가 올바르지 않아요');
  }
  await deps.saveChallenge(userId, { otp_verified_at: new Date(now).toISOString(), failed_attempts: 0 });
  return json({ verified: true, expires_at: new Date(ms(c.password_verified_at) + REAUTH_WINDOW_MS).toISOString() });
}

async function release(deps: ForceReleaseDeps, userId: string, expectedCoreId: string | undefined, now: number) {
  // consume first: a replayed release request finds nothing, even when two arrive concurrently
  const c = await deps.consumeChallenge(userId);
  if (!c || !fresh(c.password_verified_at, now) || !fresh(c.otp_verified_at, now) ||
      ms(c.otp_verified_at) < ms(c.password_verified_at)) {
    throw new HttpError(403, 'reauth_required', '비밀번호와 이메일 인증을 다시 진행해주세요');
  }
  const core = await deps.findActiveCore(userId);
  if (!core) throw new HttpError(404, 'no_core_device', '해제할 Core PC가 없어요');
  if (expectedCoreId && expectedCoreId !== core.id) {
    throw new HttpError(409, 'core_changed', 'the Core device changed; reload and retry');
  }

  await deps.revokeDevice(userId, core.id);

  let sessionRevoked = false;
  if (core.session_id) {
    try {
      sessionRevoked = await deps.revokeSession(userId, core.session_id);
    } catch (e) {
      // the device row is already revoked, which is what the runtime and clients enforce; do not fail the release
      console.error('revoke session failed', e);
    }
  }
  await deps.broadcast(userId, 'core_released', { device_id: core.id, at: new Date(now).toISOString() });
  return json({ released: true, device_id: core.id, session_revoked: sessionRevoked });
}

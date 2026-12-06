// Sliding-window failure limiter: after `max` failures inside `windowMs` the caller is locked out until
// `lockMs` after the most recent failure. With windowMs == lockMs the lock lifts exactly when the failures age out.

export interface LimitConfig {
  max: number;
  windowMs: number;
  lockMs: number;
}

export const PAIRING_LIMIT: LimitConfig = { max: 5, windowMs: 10 * 60_000, lockMs: 10 * 60_000 };

export interface LockStatus {
  locked: boolean;
  /** ms epoch when the lock ends (only when locked) */
  until?: number;
  retryAfterSeconds?: number;
  /** failures counted inside the window */
  failures: number;
}

export function lockStatus(failureTimes: number[], now: number, cfg: LimitConfig = PAIRING_LIMIT): LockStatus {
  const recent = failureTimes.filter((t) => t > now - cfg.windowMs && t <= now);
  if (recent.length < cfg.max) return { locked: false, failures: recent.length };
  const latest = Math.max(...recent);
  const until = latest + cfg.lockMs;
  if (until <= now) return { locked: false, failures: recent.length };
  return { locked: true, until, retryAfterSeconds: Math.ceil((until - now) / 1000), failures: recent.length };
}

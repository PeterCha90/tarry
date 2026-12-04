/** Clients treat Core as offline when devices.last_seen_at is older than 90 s. */
export const CORE_OFFLINE_AFTER_MS = 90_000;
/** Runtime heartbeat period. */
export const CORE_HEARTBEAT_MS = 30_000;

export function isCoreOnline(
  lastSeenAt: string | Date | null | undefined,
  now: Date | number = Date.now(),
): boolean {
  if (lastSeenAt == null) return false;
  const seen = lastSeenAt instanceof Date ? lastSeenAt.getTime() : Date.parse(lastSeenAt);
  if (Number.isNaN(seen)) return false;
  const nowMs = now instanceof Date ? now.getTime() : now;
  return nowMs - seen <= CORE_OFFLINE_AFTER_MS;
}

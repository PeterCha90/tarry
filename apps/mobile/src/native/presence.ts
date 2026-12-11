import { CORE_HEARTBEAT_MS } from '@tarry/shared';

/**
 * Keeps this phone's "last seen" fresh while it is switched on: one beat right away, then one per interval.
 * It is switched on while the app is in front (iOS stops timers in the background anyway), so "online" for a
 * phone means "the app was open within the last minute and a half". A beat that fails (offline, the phone
 * was unlinked) is dropped; the next one tries again.
 */
export function createPresenceBeat(beat: () => Promise<unknown>, everyMs: number = CORE_HEARTBEAT_MS) {
  let timer: ReturnType<typeof setInterval> | null = null;
  const once = () => void beat().catch(() => undefined);
  return {
    set(on: boolean): void {
      if (on === (timer !== null)) return;
      if (on) {
        once();
        timer = setInterval(once, everyMs);
      } else if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}

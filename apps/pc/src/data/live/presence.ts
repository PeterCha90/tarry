import { CORE_HEARTBEAT_MS } from '@tarry/shared';

/**
 * Keeps a device's "last seen" fresh while it is switched on: one beat right away, then one per interval.
 *
 * Used by a Mac that is linked but is not the Core. The Core never uses it: there the sign of life belongs to
 * the runtime and means "jobs can run", which an open window does not prove. A beat that fails (offline, the
 * device was unlinked) is dropped; the next one tries again.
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

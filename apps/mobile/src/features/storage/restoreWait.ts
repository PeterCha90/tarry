import type { StorageFile } from '@tarry/shared';
import type { Store } from '@/data/ports';

/** How long a tap waits for another device to upload the file again before it gives up (the request stays pending). */
export const RESTORE_WAIT_MS = 20_000;

export interface RestoreWait {
  /** The new transfer id once the row points at one other than `staleTransferId`; null on timeout or cancel. */
  result: Promise<string | null>;
  cancel: () => void;
}

/**
 * Waits for a storage row (same `fileId`) to carry a different `transfer_id` than the expired one. A device that
 * has the file answers a restore request by changing it, and the change reaches the store by itself.
 */
export function waitForRestore(
  store: Store<{ files: StorageFile[] }>,
  fileId: string,
  staleTransferId: string,
  timeoutMs: number = RESTORE_WAIT_MS,
  timers: { set: typeof setTimeout; clear: typeof clearTimeout } = { set: setTimeout, clear: clearTimeout },
): RestoreWait {
  let finish: (id: string | null) => void = () => {};
  let unsubscribe: () => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = new Promise<string | null>((resolve) => {
    let done = false;
    finish = (id) => {
      if (done) return;
      done = true;
      unsubscribe();
      if (timer !== undefined) timers.clear(timer);
      resolve(id);
    };
    const check = () => {
      const row = store.getSnapshot().files.find((f) => f.id === fileId);
      if (row && row.transfer_id !== staleTransferId) finish(row.transfer_id);
    };
    unsubscribe = store.subscribe(check);
    timer = timers.set(() => finish(null), timeoutMs);
    check();
  });
  return { result, cancel: () => finish(null) };
}

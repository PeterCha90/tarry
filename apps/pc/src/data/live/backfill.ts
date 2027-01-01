/** Puts this PC's copies back on the relay for the 저장소 files it no longer has: once per account and app run. */
import { backfillMissingFiles } from '@tarry/client';
import { sealedSize } from '@tarry/relay/client';
import type { StorageFile } from '@tarry/shared';
import type { NativeApi } from '../../native/bridge';
import type { Store } from '../ports';
import { createStore } from '../store';
import type { EncryptedRelay } from './relay';

const NONE: readonly string[] = [];

export function createBackfill(deps: {
  listFiles(): Promise<StorageFile[]>;
  relay: Pick<EncryptedRelay, 'missing' | 'restore'> | null;
  readAttachment: NativeApi['readAttachment'];
}) {
  const notFound = createStore<readonly string[]>(NONE);
  const results = new Map<string, readonly string[]>();
  let running: { userId: string; abort: AbortController } | null = null;
  /** whose result `notFound` shows */
  let shown: string | null = null;
  let rechecking = false;

  return {
    /** Transfer ids that neither the relay nor this PC has. */
    notFound: notFound as Store<readonly string[]>,
    async run(userId: string): Promise<void> {
      const { relay } = deps;
      if (!relay) return;
      shown = userId;
      const known = results.get(userId);
      if (known) return notFound.set(known);
      const abort = new AbortController();
      running = { userId, abort };
      results.set(userId, NONE);
      try {
        const res = await backfillMissingFiles({
          files: await deps.listFiles(),
          relay,
          sealedSize,
          readLocal: async (f) => (await deps.readAttachment(f.transfer_id).catch(() => null))?.bytes ?? null,
          signal: abort.signal,
        });
        if (abort.signal.aborted) return;
        results.set(userId, res.notFound);
        notFound.set(res.notFound);
      } catch {
        /* an older relay (404) or no network: the next app run tries again */
      }
    },
    /** Another device may have uploaded a missing file again: ask the relay before going on calling it missing. */
    async recheck(): Promise<void> {
      const { relay } = deps;
      const ids = notFound.getSnapshot();
      const userId = shown;
      if (!relay || !userId || rechecking || ids.length === 0) return;
      rechecking = true;
      try {
        const still = new Set(await relay.missing([...ids]));
        const now = notFound.getSnapshot();
        const next = now.filter((id) => !ids.includes(id) || still.has(id));
        if (shown !== userId || next.length === now.length) return;
        results.set(userId, next);
        notFound.set(next);
      } catch {
        /* offline: the mark stays until the next look */
      } finally {
        rechecking = false;
      }
    },
    /** Signed out: stop, and show nothing of this account. A run cut short starts over on the next sign-in. */
    reset(): void {
      if (running && !running.abort.signal.aborted) {
        running.abort.abort();
        if (results.get(running.userId) === NONE) results.delete(running.userId);
      }
      running = null;
      shown = null;
      notFound.set(NONE);
    },
  };
}

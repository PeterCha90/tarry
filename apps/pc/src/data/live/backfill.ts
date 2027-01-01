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

  return {
    /** Transfer ids that neither the relay nor this PC has. */
    notFound: notFound as Store<readonly string[]>,
    async run(userId: string): Promise<void> {
      const { relay } = deps;
      if (!relay) return;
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
    /** Signed out: stop, and show nothing of this account. A run cut short starts over on the next sign-in. */
    reset(): void {
      if (running && !running.abort.signal.aborted) {
        running.abort.abort();
        if (results.get(running.userId) === NONE) results.delete(running.userId);
      }
      running = null;
      notFound.set(NONE);
    },
  };
}

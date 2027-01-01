/** Uploads again, once per account per app launch, the kept files the relay no longer has. */
import { backfillMissingFiles, type BackfillDeps } from '@tarry/client';
import { sealedSize } from '@tarry/relay/client';
import type { StorageFile } from '@tarry/shared';
import { listReceivedFiles, readLocalFile } from './fileTransfer';

/** Copies are stored as `<first 8 chars of the transfer id>-<name>`; the size tells two with one prefix apart.
 * A memo file's recorded size is the sealed one. */
export function findLocalCopy(file: Pick<StorageFile, 'transfer_id' | 'size'>, received: readonly { uri: string; size: number }[]): string | null {
  const prefix = `${file.transfer_id.slice(0, 8)}-`;
  return received.find((f) => (f.size === file.size || sealedSize(f.size) === file.size) && (f.uri.split('/').pop() ?? '').startsWith(prefix))?.uri ?? null;
}

/** This phone's copy of a kept file, or null. */
export async function readLocalCopy(file: StorageFile): Promise<Uint8Array | null> {
  const uri = findLocalCopy(file, listReceivedFiles());
  return uri ? readLocalFile(uri) : null;
}

export interface BackfillRunnerDeps {
  userId(): string | null;
  /** null without a relay that can tell what is missing. */
  relay(): BackfillDeps['relay'] | null;
  listFiles(): Promise<StorageFile[]>;
  readLocal: BackfillDeps['readLocal'];
  /** Transfer ids that neither the server nor this phone has. */
  onNotFound(ids: string[]): void;
}

export function createBackfill(deps: BackfillRunnerDeps) {
  const done = new Set<string>();
  let running: AbortController | null = null;
  return {
    /** The account changed: nothing more of the previous one's files may go up. */
    reset(): void {
      running?.abort();
      running = null;
    },
    async run(): Promise<void> {
      const userId = deps.userId();
      const relay = deps.relay();
      if (!userId || !relay || done.has(userId)) return;
      done.add(userId);
      const controller = new AbortController();
      running = controller;
      try {
        const files = await deps.listFiles();
        const result = await backfillMissingFiles({ files, relay, readLocal: deps.readLocal, sealedSize, signal: controller.signal });
        if (!controller.signal.aborted) deps.onNotFound(result.notFound);
      } catch {
        // offline, or a relay from before kept files: the next app launch asks again
      }
    },
  };
}

import type { FileTransfer, StorageFile } from '@tarry/shared';

/** Files one run of "fetch the pictures of my notes" asks for at most. */
export const RESTORE_BULK_LIMIT = 200;
/** How long opening a file waits for another device to send it before saying it will arrive later. */
export const RESTORE_WAIT_MS = 20_000;

/** Device-local memory of the transfer id each file's copy is kept under. */
export interface HeldIndex {
  get(fileId: string): string | undefined;
  set(fileId: string, transferId: string): void;
}

/**
 * The transfer id this device keeps a copy of the file under, or null. A file sent again gets a new transfer id, so a
 * copy made before that is only found through `index`.
 */
export async function heldTransferId(
  file: StorageFile,
  has: (transferId: string, file: StorageFile) => boolean | Promise<boolean>,
  index: HeldIndex,
): Promise<string | null> {
  if (await has(file.transfer_id, file)) {
    index.set(file.id, file.transfer_id);
    return file.transfer_id;
  }
  const before = index.get(file.id);
  return before && before !== file.transfer_id && (await has(before, file)) ? before : null;
}

/** The note pictures worth asking for: no copy here, not on the relay, not already asked for. Keeps the order given. */
export async function pickBulkRestore({
  noteFileIds,
  files,
  transfers,
  isHeld,
  now,
  limit = RESTORE_BULK_LIMIT,
}: {
  noteFileIds: readonly string[];
  files: readonly StorageFile[];
  transfers: readonly Pick<FileTransfer, 'id' | 'expires_at'>[];
  isHeld(file: StorageFile): Promise<boolean>;
  now: number;
  limit?: number;
}): Promise<string[]> {
  const byId = new Map(files.map((f) => [f.id, f]));
  const live = new Set(transfers.filter((t) => Date.parse(t.expires_at) > now).map((t) => t.id));
  const picked: string[] = [];
  for (const id of new Set(noteFileIds)) {
    if (picked.length >= limit) break;
    const file = byId.get(id);
    if (!file || file.restore_requested_at || live.has(file.transfer_id) || (await isHeld(file))) continue;
    picked.push(id);
  }
  return picked;
}

export interface RestoreResponderDeps {
  listFiles(): Promise<StorageFile[]>;
  /** This device's copy, or null. */
  readCopy(file: StorageFile): Promise<Uint8Array | null>;
  /** Returns the new transfer id. */
  upload(file: StorageFile, bytes: Uint8Array): Promise<string>;
  keepCopy(transferId: string, file: StorageFile, bytes: Uint8Array): Promise<void>;
  complete(id: string, transferId: string): Promise<StorageFile | null>;
  /** Length a plain file has once sealed (`sealedSize` of `@tarry/relay`). */
  sealedSize(plainBytes: number): number;
}

/**
 * Answers other devices' requests for files this device keeps. `run` on every change of the files; `retry` when a
 * failure may have passed (back online); `reset` when the account changes.
 */
export function createRestoreResponder(deps: RestoreResponderDeps): { run(): Promise<number>; retry(): void; reset(): void } {
  // by request (`id:restore_requested_at`), so that a later request for the same file is answered again
  const answered = new Set<string>();
  const failed = new Set<string>();
  let abort = new AbortController();
  let running: Promise<number> | null = null;
  let again = false;

  // a partial or replaced copy must not become the file everyone gets; some rows record no size or the sealed one
  const whole = (file: StorageFile, length: number): boolean =>
    length > 0 && (file.size === 0 || length === file.size || deps.sealedSize(length) === file.size);

  // one file at a time, so that it does not crowd out what the user is doing
  async function pass(signal: AbortSignal): Promise<number> {
    let sent = 0;
    const files = await deps.listFiles();
    for (const file of files) {
      if (signal.aborted) break;
      if (!file.restore_requested_at) continue;
      const key = `${file.id}:${file.restore_requested_at}`;
      if (answered.has(key) || failed.has(key)) continue;
      try {
        const bytes = await deps.readCopy(file);
        if (signal.aborted) break;
        if (!bytes || !whole(file, bytes.length)) continue;
        const transferId = await deps.upload(file, bytes);
        if (signal.aborted) break;
        await deps.keepCopy(transferId, file, bytes);
        if (signal.aborted) break;
        const row = await deps.complete(file.id, transferId);
        if (signal.aborted) break;
        answered.add(key);
        if (row) sent += 1;
      } catch {
        if (!signal.aborted) failed.add(key);
      }
    }
    return sent;
  }

  async function drain(signal: AbortSignal): Promise<number> {
    let sent = 0;
    try {
      do {
        again = false;
        sent += await pass(signal);
      } while (again && !signal.aborted);
      return sent;
    } finally {
      // after a reset, `running` belongs to a newer pass
      if (!signal.aborted) running = null;
    }
  }

  return {
    run() {
      if (running) again = true;
      else running = drain(abort.signal);
      return running;
    },
    retry() {
      failed.clear();
    },
    reset() {
      abort.abort();
      abort = new AbortController();
      running = null;
      again = false;
      answered.clear();
      failed.clear();
    },
  };
}

/** Whether an upload is a file sent again, which devices should not announce or save as a new one. */
export function isRestoreTransfer(t: Pick<FileTransfer, 'id' | 'file_name'>, files: readonly StorageFile[]): boolean {
  // the upload shows up before its row is completed: an open request for that name stands in for it
  return files.some((f) => (f.transfer_id === t.id && !!f.restored_at) || (!!f.restore_requested_at && f.file_name === t.file_name));
}

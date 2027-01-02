import type { FileTransfer, StorageFile } from '@tarry/shared';

/** Files one run of "fetch the pictures of my notes" asks for at most. */
export const RESTORE_BULK_LIMIT = 200;
/** How long opening a file waits for another device to send it before saying it will arrive later. */
export const RESTORE_WAIT_MS = 20_000;
/** How long after a request was answered another upload of that file still counts as an answer to it. */
export const RESTORE_MATCH_WINDOW_MS = 10 * 60_000;

/** Device-local memory of the transfer id each file's copy is kept under. */
export interface HeldIndex {
  get(fileId: string): string | undefined;
  set(fileId: string, transferId: string): void;
}

/**
 * The transfer id this device keeps a copy of the file under, or null. A file sent again gets a new transfer id, so a
 * copy made before that is found by the id the file was created with, or through `index`.
 */
export async function heldTransferId(
  file: StorageFile,
  has: (transferId: string, file: StorageFile) => boolean | Promise<boolean>,
  index: HeldIndex,
): Promise<string | null> {
  for (const id of new Set([file.transfer_id, file.origin_transfer_id])) {
    if (id && (await has(id, file))) {
      index.set(file.id, id);
      return id;
    }
  }
  const before = index.get(file.id);
  return before && before !== file.transfer_id && before !== file.origin_transfer_id && (await has(before, file)) ? before : null;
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
  /** Returns the new transfer id. `signal` aborts when the account changes. */
  upload(file: StorageFile, bytes: Uint8Array, signal: AbortSignal): Promise<string>;
  keepCopy(transferId: string, file: StorageFile, bytes: Uint8Array): Promise<void>;
  complete(id: string, transferId: string): Promise<StorageFile | null>;
  /** Deletes an upload from the relay. */
  remove(transferId: string): Promise<void>;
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

  // an upload no row will point at would reach the other devices as a new file; best effort, it expires anyway
  const drop = async (transferId: string): Promise<void> => {
    try {
      await deps.remove(transferId);
    } catch {
      /* ignored */
    }
  };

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
        // the list may be many uploads old: another device may have answered since
        const now = (await deps.listFiles()).find((f) => f.id === file.id);
        if (signal.aborted) break;
        if (now?.restore_requested_at !== file.restore_requested_at) continue;
        const transferId = await deps.upload(now, bytes, signal);
        if (signal.aborted) {
          await drop(transferId);
          break;
        }
        await deps.keepCopy(transferId, now, bytes);
        if (signal.aborted) break;
        const row = await deps.complete(file.id, transferId);
        if (!row) await drop(transferId);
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

// `sealedSize` of `@tarry/relay` with its default chunk, which every app uses; this package does not depend on it
const sealedLength = (plain: number): number => 16 + plain + Math.max(1, Math.ceil(plain / (1024 * 1024))) * 16;

/** Whether an upload is a file sent again, which devices should not announce or save as a new one. */
export function isRestoreTransfer(t: Pick<FileTransfer, 'id' | 'file_name' | 'size' | 'created_at'>, files: readonly StorageFile[]): boolean {
  const owners = files.filter((f) => f.transfer_id === t.id);
  if (owners.length > 0) return owners.some((f) => !!f.restored_at);
  // the upload shows up before its row is completed, and one that lost to another device never gets a row:
  // an open or just answered request for such a file stands in. Names like image.jpg repeat, hence the size.
  return files.some(
    (f) =>
      f.file_name === t.file_name &&
      (f.size === 0 || t.size === f.size || t.size === sealedLength(f.size)) &&
      (!!f.restore_requested_at ||
        (!!f.restored_at && Math.abs(Date.parse(t.created_at) - Date.parse(f.restored_at)) <= RESTORE_MATCH_WINDOW_MS)),
  );
}

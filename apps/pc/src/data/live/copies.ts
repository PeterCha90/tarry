/** The copies this PC keeps of files: where they are found, and the marker that stops the Core's cleanup removing them. */
import { heldTransferId, type HeldIndex } from '@tarry/client';
import type { StorageFile } from '@tarry/shared';
import type { NativeApi } from '../../native/bridge';
import { createStore } from '../store';
import type { KeyValueStorage } from './platform';

export const HELD_COPIES_KEY = 'tarry.pc.heldCopies';

export function createCopies(native: NativeApi, storage: KeyValueStorage) {
  let held: Record<string, string> | null = null;
  const load = (): Record<string, string> => {
    if (held) return held;
    try {
      held = JSON.parse(storage.getItem(HELD_COPIES_KEY) ?? '{}') as Record<string, string>;
    } catch {
      held = {};
    }
    return held;
  };
  /** Moves when the index does, for what is derived from `knows`. */
  const version = createStore(0);
  const index: HeldIndex = {
    get: (fileId) => load()[fileId],
    set(fileId, transferId) {
      const map = load();
      if (map[fileId] === transferId) return;
      map[fileId] = transferId;
      version.set(version.getSnapshot() + 1);
      try {
        storage.setItem(HELD_COPIES_KEY, JSON.stringify(map));
      } catch {
        /* the copy is still found by the ids on its row */
      }
    },
  };
  /** Transfer ids marked in this app run. */
  const marked = new Set<string>();
  /** Ids the catch-up found no copy under: each look is a native call, so it is not repeated until one is saved. */
  const looked = new Set<string>();
  const has = async (transferId: string) => (await native.attachmentName(transferId).catch(() => null)) !== null;

  async function look(transferId: string): Promise<boolean> {
    if (marked.has(transferId)) return true;
    if (looked.has(transferId)) return false;
    const found = await has(transferId);
    if (!found) looked.add(transferId);
    return found;
  }

  async function keep(transferId: string): Promise<void> {
    if (marked.has(transferId)) return;
    try {
      await native.keepAttachment(transferId);
      marked.add(transferId);
    } catch {
      /* tried again on the next load of the files */
    }
  }

  async function hold(fileId: string, transferId: string): Promise<void> {
    looked.delete(transferId);
    index.set(fileId, transferId);
    await keep(transferId);
  }

  const heldId = (file: StorageFile) => heldTransferId(file, has, index);

  return {
    has,
    version,
    /** Whether a copy of this row has been found on this PC, under any of its ids. */
    knows: (fileId: string) => index.get(fileId) !== undefined,
    keep,
    hold,
    heldId,
    /** This PC's copy of a storage file, under whichever id it was kept. */
    async read(file: StorageFile) {
      const id = await heldId(file);
      return id ? native.readAttachment(id).catch(() => null) : null;
    },
    /** `fileId`: the storage row of this file, which makes the copy one to keep for good. */
    async save(transferId: string, name: string, bytes: Uint8Array, fileId?: string): Promise<void> {
      await native.saveAttachment(transferId, name, bytes);
      looked.delete(transferId);
      if (fileId) await hold(fileId, transferId);
    },
    /** Marks every file this PC holds. Also covers copies saved before their row was known. */
    async catchUp(files: readonly StorageFile[]): Promise<void> {
      for (const file of files) {
        if (marked.has(file.transfer_id)) continue;
        // the copy under the id the row has moved on from
        const before = index.get(file.id);
        if (before && (await look(before))) await keep(before);
        const id = await heldTransferId(file, look, index);
        if (id) await keep(id);
      }
    },
  };
}

export type Copies = ReturnType<typeof createCopies>;

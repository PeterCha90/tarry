/** The copies this PC keeps of files: where they are found, and the marker that stops the Core's cleanup removing them. */
import { heldTransferId, type HeldIndex } from '@tarry/client';
import type { StorageFile } from '@tarry/shared';
import type { NativeApi } from '../../native/bridge';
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
  const index: HeldIndex = {
    get: (fileId) => load()[fileId],
    set(fileId, transferId) {
      const map = load();
      if (map[fileId] === transferId) return;
      map[fileId] = transferId;
      try {
        storage.setItem(HELD_COPIES_KEY, JSON.stringify(map));
      } catch {
        /* the copy is still found by the ids on its row */
      }
    },
  };
  /** Transfer ids marked in this app run. */
  const marked = new Set<string>();
  const has = async (transferId: string) => (await native.attachmentName(transferId).catch(() => null)) !== null;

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
    index.set(fileId, transferId);
    await keep(transferId);
  }

  const heldId = (file: StorageFile) => heldTransferId(file, has, index);

  return {
    has,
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
      if (fileId) await hold(fileId, transferId);
    },
    /** Marks every file this PC holds. Also covers copies saved before their row was known. */
    async catchUp(files: readonly StorageFile[]): Promise<void> {
      for (const file of files) {
        if (marked.has(file.transfer_id)) continue;
        // the copy under the id the row has moved on from
        const before = index.get(file.id);
        if (before) await keep(before);
        const id = await heldId(file);
        if (id) await keep(id);
      }
    },
  };
}

export type Copies = ReturnType<typeof createCopies>;

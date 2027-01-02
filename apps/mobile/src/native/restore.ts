/** This phone's copies of stored files, used to send a file back to a device that lacks it. */
import type { HeldIndex } from '@tarry/client';
import { sealedSize } from '@tarry/relay/client';
import type { StorageFile } from '@tarry/shared';
import { File, Paths } from 'expo-file-system';

/** Copies are stored as `<first 8 chars of the transfer id>-<name>`; the size tells two with one prefix apart.
 * A memo file's recorded size is the sealed one, and some rows record none (0). */
export function findLocalCopy(file: Pick<StorageFile, 'transfer_id' | 'size'>, received: readonly { uri: string; size: number }[]): string | null {
  const prefix = `${file.transfer_id.slice(0, 8)}-`;
  const fits = (size: number) => size > 0 && (file.size === 0 || size === file.size || sealedSize(size) === file.size);
  return received.find((f) => fits(f.size) && (f.uri.split('/').pop() ?? '').startsWith(prefix))?.uri ?? null;
}

const indexFile = () => new File(Paths.document, 'tarry-held.json');
const onDisk = {
  read(): string | null {
    const file = indexFile();
    return file.exists ? file.textSync() : null;
  },
  write(text: string): void {
    const file = indexFile();
    if (!file.exists) file.create();
    file.writeSync(text);
  },
};

/** Remembers the id each file's copy is kept under: a file sent again gets a new one. */
export function createHeldIndex(file: { read(): string | null; write(s: string): void } = onDisk): HeldIndex {
  let ids: Record<string, string> | null = null;
  const load = (): Record<string, string> => {
    if (ids) return ids;
    try {
      const stored: unknown = JSON.parse(file.read() ?? '{}');
      ids = typeof stored === 'object' && stored !== null ? (stored as Record<string, string>) : {};
    } catch {
      ids = {}; // unreadable: the copies are found again by their current ids
    }
    return ids;
  };
  return {
    get: (fileId) => load()[fileId],
    set(fileId, transferId) {
      const all = load();
      if (all[fileId] === transferId) return;
      all[fileId] = transferId;
      try {
        file.write(JSON.stringify(all));
      } catch {
        // still remembered until the app closes
      }
    },
  };
}

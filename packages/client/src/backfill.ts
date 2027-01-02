import type { StorageFile } from '@tarry/shared';
import type { RelayClient } from './types.js';

export interface BackfillDeps {
  files: readonly StorageFile[];
  relay: Required<Pick<RelayClient, 'missing' | 'restore'>>;
  /** this device's copy, or null */
  readLocal(file: StorageFile): Promise<Uint8Array | null>;
  /** length a plain file has once sealed (`sealedSize` of `@tarry/relay`) */
  sealedSize(plainBytes: number): number;
  signal?: AbortSignal;
}

/** All three hold transfer ids. */
export interface BackfillResult {
  restored: string[];
  notFound: string[];
  failed: string[];
}

const alreadyThere = (e: unknown): boolean => {
  const err = e as { code?: unknown; cause?: { code?: unknown } } | null;
  return err?.code === 'already_exists' || err?.cause?.code === 'already_exists';
};

/**
 * Uploads again, from this device's copies, the 저장소 files the relay no longer has. One at a time so that it
 * does not crowd out what the user is doing. Rejects only when the relay cannot say which files are missing.
 */
export async function backfillMissingFiles({ files, relay, readLocal, sealedSize, signal }: BackfillDeps): Promise<BackfillResult> {
  const result: BackfillResult = { restored: [], notFound: [], failed: [] };
  if (files.length === 0 || signal?.aborted) return result;
  const missing = new Set(await relay.missing([...new Set(files.map((f) => f.transfer_id))]));
  for (const file of files) {
    if (signal?.aborted) break;
    const id = file.transfer_id;
    // also skips a second entry of the same transfer
    if (!missing.delete(id)) continue;
    try {
      const data = await readLocal(file);
      // a partial or replaced copy must not become the server's version; a memo file recorded its sealed size
      if (!data || (data.byteLength !== file.size && sealedSize(data.byteLength) !== file.size)) {
        result.notFound.push(id);
        continue;
      }
      if (signal?.aborted) break;
      await relay.restore(id, {
        data,
        fileName: file.file_name,
        ...(file.mime_type ? { mimeType: file.mime_type } : {}),
        retain: true,
        ...(signal ? { signal } : {}),
      });
      result.restored.push(id);
    } catch (e) {
      if (alreadyThere(e)) result.restored.push(id);
      else if (!signal?.aborted) result.failed.push(id);
    }
  }
  return result;
}

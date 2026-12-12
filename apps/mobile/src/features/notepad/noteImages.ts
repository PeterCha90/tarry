import { noteImageFileId, noteImageRefs, embedNoteImages, noteFileName } from '@tarry/client';
import type { StorageFile } from '@tarry/shared';
import type { ChatAttachment, Store } from '@/data/ports';
import { waitForRestore } from '@/features/storage/restoreWait';

/** How long a picture waits for the storage list to load before it calls its file missing. */
export const STORAGE_LOAD_WAIT_MS = 10_000;

const EXTENSION_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/** The MIME type of a picture: the row's own, else from the extension of its name, else PNG. */
export function imageMime(row: Pick<StorageFile, 'mime_type' | 'file_name'>): string {
  if (row.mime_type) return row.mime_type;
  const ext = row.file_name.toLowerCase().split('.').pop() ?? '';
  return EXTENSION_MIME[ext] ?? 'image/png';
}

export interface NoteImageDeps {
  store: Store<{ files: StorageFile[]; loading: boolean }>;
  requestRestore: (id: string) => Promise<{ ok: boolean }>;
  /** Null without a relay (sample data): nothing can be fetched, so pictures are unavailable. */
  locate: ((a: ChatAttachment, opts?: { onExpired?: () => void }) => Promise<string | null>) | null;
  toDataUrl: (uri: string, mime: string) => Promise<string>;
  loadWaitMs?: number;
}

export interface NoteImageResolver {
  /** A `data:` URL for a picture reference, or null when the picture is not available. Never rejects. */
  resolve: (src: string) => Promise<string | null>;
  /** Stops pending waits (they resolve to null); later answers are not wanted. */
  dispose: () => void;
  /** Undoes `dispose` (a development remount runs the cleanup and then the effect again). */
  enable: () => void;
}

const toAttachment = (file: StorageFile, transferId: string): ChatAttachment => ({
  id: transferId,
  name: file.file_name,
  mimeType: file.mime_type,
  size: file.size,
  kind: 'image',
  uri: null,
  transfer: 'ready',
});

/**
 * Turns picture references of a note into `data:` URLs: the storage row, a local copy of its file (downloaded, or
 * asked back from the Core PC when the relay dropped it), then its bytes. Requests for the same reference that
 * arrive while one is running share it.
 */
export function createNoteImageResolver(deps: NoteImageDeps): NoteImageResolver {
  const inflight = new Map<string, Promise<string | null>>();
  const cancels = new Set<() => void>();
  let disposed = false;

  const rowFor = async (id: string): Promise<StorageFile | null> => {
    const find = () => deps.store.getSnapshot().files.find((f) => f.id === id) ?? null;
    if (deps.store.getSnapshot().loading) {
      await new Promise<void>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let unsubscribe: () => void = () => {};
        const finish = () => {
          if (timer !== undefined) clearTimeout(timer);
          cancels.delete(finish);
          unsubscribe();
          resolve();
        };
        cancels.add(finish);
        unsubscribe = deps.store.subscribe(() => {
          if (!deps.store.getSnapshot().loading) finish();
        });
        timer = setTimeout(finish, deps.loadWaitMs ?? STORAGE_LOAD_WAIT_MS);
        if (!deps.store.getSnapshot().loading) finish();
      });
    }
    return find();
  };

  const run = async (src: string): Promise<string | null> => {
    const fileId = noteImageFileId(src);
    if (!fileId || !deps.locate) return null;
    const row = await rowFor(fileId);
    if (!row || disposed) return null;
    let expired = false;
    let uri = await deps.locate(toAttachment(row, row.transfer_id), { onExpired: () => void (expired = true) });
    if (!uri && expired && !disposed) {
      const asked = await deps.requestRestore(row.id);
      if (!asked.ok || disposed) return null;
      const wait = waitForRestore(deps.store, row.id, row.transfer_id);
      cancels.add(wait.cancel);
      let next: string | null;
      try {
        next = await wait.result;
      } finally {
        cancels.delete(wait.cancel);
      }
      if (!next || disposed) return null;
      uri = await deps.locate(toAttachment(row, next), { onExpired: () => {} });
    }
    if (!uri || disposed) return null;
    return deps.toDataUrl(uri, imageMime(row));
  };

  return {
    resolve(src) {
      const running = inflight.get(src);
      if (running) return running;
      const p = run(src)
        .catch(() => null)
        .finally(() => inflight.delete(src));
      inflight.set(src, p);
      return p;
    },
    enable() {
      disposed = false;
    },
    dispose() {
      disposed = true;
      for (const cancel of [...cancels]) cancel();
    },
  };
}

export interface NoteExport {
  /** The Markdown with every available picture written into it. */
  text: string;
  fileName: string;
  /** How many pictures could not be included. */
  missing: number;
}

/** What a note exports as: its text with pictures embedded and a file name from its title. Null for an empty note. */
export async function buildNoteExport(markdown: string, fallbackName: string, resolve: (src: string) => Promise<string | null>): Promise<NoteExport | null> {
  if (markdown.trim() === '') return null;
  const urls = new Map<string, string>();
  for (const ref of noteImageRefs(markdown)) {
    const url = await resolve(ref);
    if (url) urls.set(ref, url);
  }
  const embedded = embedNoteImages(markdown, urls);
  return { text: embedded.markdown, fileName: noteFileName(markdown, fallbackName), missing: embedded.missing.length };
}

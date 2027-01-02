import { noteImageFileId, noteImageSrc, noteImageUses, embedNoteImages, noteFileName, type NoteImageCrop } from '@tarry/client';
import type { StorageFile } from '@tarry/shared';
import type { PictureWait } from '@tarry/notepad-editor/bridge';
import type { ChatAttachment, OutgoingAttachment, StoragePort, Store } from '@/data/ports';
import { RESTORE_WAIT_MS, waitForRestore } from '@/features/storage/restoreWait';

/** How long a picture waits for the storage list to load before it calls its file missing. */
export const STORAGE_LOAD_WAIT_MS = 10_000;
/** How long a picture may lag behind the note that shows it (both come from another device, in any order). */
export const PICTURE_ARRIVE_MS = 20_000;

const EXTENSION_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/** The MIME type of a picture: the row's own, else from the extension of its name, else PNG. */
export function imageMime(row: Pick<StorageFile, 'mime_type' | 'file_name'>): string {
  if (row.mime_type) return row.mime_type;
  const ext = row.file_name.toLowerCase().split('.').pop() ?? '';
  return EXTENSION_MIME[ext] ?? 'image/png';
}

export interface NoteImageDeps {
  store: Store<{ files: StorageFile[]; loading: boolean }>;
  /** Null without a relay (sample data): nothing can be fetched, so pictures are unavailable. */
  locate: ((a: ChatAttachment, opts?: { onExpired?: () => void; quiet?: boolean }) => Promise<string | null>) | null;
  toDataUrl: (uri: string, mime: string) => Promise<string>;
  loadWaitMs?: number;
  /** Asks the user's other devices to upload the file again. */
  requestRestore: (fileId: string) => Promise<{ ok: boolean }>;
  /** A copy of the file kept on this phone, also one from an earlier upload. */
  held: (file: StorageFile) => Promise<string | null>;
  restoreMs?: number;
}

export interface NoteImageResolver {
  /**
   * A `data:` URL for a picture reference, or null when the picture is not available. Never rejects. `arriveMs`: how
   * long to wait for a picture that is not in the list (yet); an export does not wait, and asks no device for it.
   * `onWait`: told when another device is being waited for, and when that wait ended without the picture.
   */
  resolve: (src: string, arriveMs?: number, onWait?: (state: PictureWait) => void) => Promise<string | null>;
  /** Stops pending waits (they resolve to null); later answers are not wanted. */
  dispose: () => void;
  /** Undoes `dispose` (a development remount runs the cleanup and then the effect again). */
  enable: () => void;
}

const toAttachment = (file: StorageFile): ChatAttachment => ({
  id: file.transfer_id,
  name: file.file_name,
  mimeType: file.mime_type,
  size: file.size,
  kind: 'image',
  uri: null,
  transfer: 'ready',
});

/**
 * Turns picture references of a note into `data:` URLs: the storage row, a local copy of its file (downloaded when
 * there is none, asked from another device when the server no longer has it), then its bytes. Requests for the same
 * reference that arrive while one is running share it.
 */
export function createNoteImageResolver(deps: NoteImageDeps): NoteImageResolver {
  type Running = { result: Promise<string | null>; listeners: ((state: PictureWait) => void)[]; said?: PictureWait };
  const inflight = new Map<string, Running>();
  const cancels = new Set<() => void>();
  /** Pictures that failed before: the page asks again for a while, and one notice is enough. */
  const failed = new Set<string>();
  let disposed = false;

  const rowFor = async (id: string, arriveMs: number): Promise<StorageFile | null> => {
    const find = () => deps.store.getSnapshot().files.find((f) => f.id === id) ?? null;
    // waiting also keeps the list subscribed, which is what refreshes it
    const until = (done: () => boolean, ms: number) =>
      new Promise<void>((resolve) => {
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
          if (done()) finish();
        });
        timer = setTimeout(finish, ms);
        if (done()) finish();
      });
    const loaded = () => !deps.store.getSnapshot().loading;
    if (!loaded()) await until(loaded, deps.loadWaitMs ?? STORAGE_LOAD_WAIT_MS);
    if (!find() && arriveMs > 0 && !disposed) await until(() => find() !== null, arriveMs);
    return find();
  };

  /** Asks for the file and fetches the new upload; null when no device answered in time. */
  const restore = async (row: StorageFile, quiet: boolean, report: (state: PictureWait) => void): Promise<string | null> => {
    // each request rewrites the row and wakes the other devices: one open request is enough
    const now = deps.store.getSnapshot().files.find((f) => f.id === row.id) ?? row;
    // false: uploaded again meanwhile, or the request failed, so no other device is to be spoken of
    const waiting = now.transfer_id === row.transfer_id && (Boolean(now.restore_requested_at) || (await deps.requestRestore(row.id)).ok);
    if (disposed || !deps.locate) return null;
    if (waiting) report('waiting');
    const wait = waitForRestore(deps.store, row.id, row.transfer_id, deps.restoreMs ?? RESTORE_WAIT_MS);
    cancels.add(wait.cancel);
    const transferId = await wait.result;
    cancels.delete(wait.cancel);
    if (disposed) return null;
    if (!transferId) {
      if (waiting) report('missed');
      return null;
    }
    return deps.locate(toAttachment({ ...row, transfer_id: transferId }), { onExpired: () => {}, quiet });
  };

  const run = async (src: string, arriveMs: number, report: (state: PictureWait) => void): Promise<string | null> => {
    const fileId = noteImageFileId(src);
    if (!fileId || !deps.locate) return null;
    const row = await rowFor(fileId, arriveMs);
    if (!row || disposed) return null;
    const quiet = failed.has(fileId);
    let uri = await deps.held(row);
    if (!uri) {
      // a file the server no longer has raises no notice: the page marks the picture as missing itself
      let expired = false;
      uri = await deps.locate(toAttachment(row), { onExpired: () => void (expired = true), quiet });
      if (!uri && expired && arriveMs > 0 && !disposed) uri = await restore(row, quiet, report);
    }
    if (!uri) failed.add(fileId);
    if (!uri || disposed) return null;
    return deps.toDataUrl(uri, imageMime(row));
  };

  return {
    resolve(src, arriveMs = 0, onWait) {
      // one that waits and one that does not are different questions
      const key = `${arriveMs} ${src}`;
      const running = inflight.get(key);
      if (running) {
        if (onWait) {
          running.listeners.push(onWait);
          if (running.said) onWait(running.said);
        }
        return running.result;
      }
      const entry: Running = { result: Promise.resolve(null), listeners: onWait ? [onWait] : [] };
      inflight.set(key, entry);
      const report = (state: PictureWait) => {
        entry.said = state;
        for (const tell of entry.listeners) tell(state);
      };
      entry.result = run(src, arriveMs, report)
        .catch(() => null)
        .finally(() => inflight.delete(key));
      return entry.result;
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
  /** The same name for a PDF. */
  pdfName: string;
  /** How many pictures could not be included. */
  missing: number;
}

/**
 * What a note exports as: its text with pictures embedded and a file name from its title. Null for an empty note.
 * `cut` makes the cropped version of a picture.
 */
export async function buildNoteExport(
  markdown: string,
  fallbackName: string,
  resolve: (src: string) => Promise<string | null>,
  cut: (url: string, crop: NoteImageCrop) => Promise<string | null>,
): Promise<NoteExport | null> {
  if (markdown.trim() === '') return null;
  const urls = new Map<string, string>();
  for (const { ref, crop, key } of noteImageUses(markdown)) {
    const whole = await resolve(ref);
    // what was cropped away must not leave in the file: a picture that cannot be cut counts as missing
    const url = whole && crop ? await cut(whole, crop) : whole;
    if (url) urls.set(key, url);
  }
  const embedded = embedNoteImages(markdown, urls);
  return { text: embedded.markdown, fileName: noteFileName(markdown, fallbackName), pdfName: noteFileName(markdown, fallbackName, 'pdf'), missing: embedded.missing.length };
}

/** Waits for the storage list to be there (it may still be loading right after the app starts). */
async function storageLoaded(store: Store<{ loading: boolean }>, ms: number): Promise<void> {
  if (!store.getSnapshot().loading) return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      off();
      resolve();
    };
    const timer = setTimeout(finish, ms);
    const off = store.subscribe(() => {
      if (!store.getSnapshot().loading) finish();
    });
  });
}

/**
 * Files a picture in the 저장소 folder for note pictures (the same top-level folder the PC uses, made when it is
 * missing) and answers with the reference to write into the note. Throws with a message to show.
 */
export async function storeNotePicture(
  storage: Pick<StoragePort, 'state' | 'createFolder' | 'upload'>,
  file: OutgoingAttachment,
  folderName: string,
  loadWaitMs = STORAGE_LOAD_WAIT_MS,
): Promise<{ src: string; alt: string }> {
  await storageLoaded(storage.state, loadWaitMs);
  const find = () => storage.state.getSnapshot().folders.find((f) => f.parent_id === null && f.name === folderName)?.id;
  let folder = find();
  if (!folder) {
    const made = await storage.createFolder(folderName, null);
    // made a moment ago by another picture or another device
    folder = made.ok ? made.value.id : find();
    if (!folder) throw new Error(made.ok ? folderName : made.error);
  }
  const res = await storage.upload(file, folder);
  if (!res.ok) throw new Error(res.error);
  return { src: noteImageSrc(res.value.id), alt: file.name };
}

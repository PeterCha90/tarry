import { embedNoteImages, noteFileName, noteImageFileId, noteImageSrc, noteImageUses, type NoteImageCrop } from '@tarry/client';
import type { StorageFile } from '@tarry/shared';
import type { TarryClient } from '../../data/ports';
import { imageMime } from '../../lib/attachmentLocal';

/** What the picture folder was called before it became "메모장 사진". */
export const OLD_IMAGE_FOLDER_NAMES = ['기록 사진'];
/** Past this a dropped picture is drawn smaller before it is stored (longest edge, in pixels). */
export const NOTE_IMAGE_MAX_EDGE = 2000;
/** A picture at or under this size and `NOTE_IMAGE_MAX_EDGE` is stored as it is. */
export const NOTE_IMAGE_KEEP_BYTES = 1_500_000;
/** How long a picture may lag behind the note that shows it (both come from another device, in any order). */
export const NOTE_IMAGE_ARRIVE_MS = 20_000;
/** How long to wait for the Core PC to bring an expired picture back. */
export const NOTE_IMAGE_RESTORE_MS = 20_000;
const STORE_READY_MS = 10_000;

export interface NoteImageBytes {
  bytes: Uint8Array;
  name: string;
  mime: string;
}

export interface NoteImages {
  /** Something an `<img>` can show for a reference in a note, or null when the picture cannot be had right now. */
  resolve(src: string): Promise<string | null>;
  /** Stores a dropped or pasted picture as a 저장소 file and answers with the reference to write into the note. */
  upload(file: File): Promise<{ src: string; alt: string }>;
  /** The note's text with its pictures written into it. */
  embed(markdown: string): Promise<{ markdown: string; missing: number }>;
  /** The note as a Markdown file that stands on its own (pictures written into the text). */
  exportFile(markdown: string, fallbackName: string): Promise<{ name: string; bytes: Uint8Array; missing: number }>;
  /** Gives a picture folder that still has an old name today's name. */
  renameOldFolder(): Promise<void>;
}

export interface NoteImagesOptions {
  /** Name of the top-level 저장소 folder the pictures are filed in (created when missing). */
  folderName: () => string;
  /** Names the folder had before: a top-level folder still called one of these is renamed instead of making a second one. */
  oldFolderNames?: string[];
  /** Message for a file over the upload limit. */
  tooLarge: (name: string) => string;
  maxBytes: number;
  restoreMs?: number;
  arriveMs?: number;
}

/** Waits until `pick` gives something, or `ms` pass. */
function waitFor<T>(store: TarryClient['storage'], pick: () => T | undefined, ms: number): Promise<T | undefined> {
  const now = pick();
  if (now !== undefined) return Promise.resolve(now);
  return new Promise((done) => {
    const finish = (v: T | undefined) => {
      clearTimeout(timer);
      off();
      done(v);
    };
    const off = store.subscribe(() => {
      const v = pick();
      if (v !== undefined) finish(v);
    });
    const timer = setTimeout(() => finish(undefined), ms);
  });
}

/**
 * Draws a big picture smaller so a note stays light on every device and in an exported file. Small pictures and
 * animations are left alone; anything the webview cannot decode is stored as it is.
 */
export async function shrinkImage(file: File): Promise<File> {
  if (file.type === 'image/gif' || file.type === 'image/svg+xml' || typeof createImageBitmap !== 'function') return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    const edge = Math.max(bitmap.width, bitmap.height);
    if (edge <= NOTE_IMAGE_MAX_EDGE && file.size <= NOTE_IMAGE_KEEP_BYTES) return file;
    const scale = Math.min(1, NOTE_IMAGE_MAX_EDGE / edge);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    const blobOf = (type: string, quality?: number) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));
    // a PNG keeps its transparency when the smaller PNG is light enough; otherwise a JPEG on white
    if (file.type === 'image/png') {
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const png = await blobOf('image/png');
      if (png && png.size <= NOTE_IMAGE_KEEP_BYTES) return new File([png], file.name, { type: 'image/png' });
    }
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const jpeg = await blobOf('image/jpeg', 0.85);
    if (!jpeg || jpeg.size >= file.size) return file;
    return new File([jpeg], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } finally {
    bitmap.close();
  }
}

/** The part of a picture a note shows, as a picture of its own; null when this webview cannot read or draw it. */
export async function cutImage(file: NoteImageBytes, crop: NoteImageCrop): Promise<NoteImageBytes | null> {
  const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.mime }));
  try {
    // an <img> rather than createImageBitmap: it reads SVG too
    const img = new Image();
    img.src = url;
    await img.decode();
    const px = (part: number, side: number) => Math.round((part / 100) * side);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, px(crop.w, img.naturalWidth));
    canvas.height = Math.max(1, px(crop.h, img.naturalHeight));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, -px(crop.x, img.naturalWidth), -px(crop.y, img.naturalHeight), img.naturalWidth, img.naturalHeight);
    const mime = file.mime === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, mime, 0.9));
    return blob && { bytes: new Uint8Array(await blob.arrayBuffer()), name: file.name, mime };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Pictures of 기록 notes on this PC. A picture is a 저장소 file: 48 hours on the relay, a copy on the device that
 * added it and on the Core PC, which uploads it again when another device asks after those 48 hours.
 */
export function createNoteImages(client: TarryClient, opts: NoteImagesOptions): NoteImages {
  const restoreMs = opts.restoreMs ?? NOTE_IMAGE_RESTORE_MS;
  const arriveMs = opts.arriveMs ?? NOTE_IMAGE_ARRIVE_MS;
  /** Object URLs by reference. Only hits are kept: a miss may be a picture that arrives later. */
  const urls = new Map<string, string>();
  const pending = new Map<string, Promise<string | null>>();

  const rowOf = (id: string): StorageFile | undefined => client.storage.getSnapshot().files.find((f) => f.id === id);

  async function findRow(id: string, waitMs: number): Promise<StorageFile | undefined> {
    // right after sign-in the list may not be here yet
    await waitFor(client.storage, () => (client.storage.getSnapshot().loading ? undefined : true), STORE_READY_MS);
    // The note can get here before its picture does. Waiting also keeps the list subscribed, which is what refreshes it.
    return rowOf(id) ?? (waitMs > 0 ? waitFor(client.storage, () => rowOf(id), waitMs) : undefined);
  }

  const fetchRow = (row: StorageFile) => client.chat.fetchAttachment({ id: row.transfer_id, name: row.file_name, size: row.size, mime: row.mime_type });

  /** Whether this PC is the one that would have to answer a restore request: asking then leads nowhere. */
  const thisIsCore = (): boolean => {
    const { devices, thisDeviceId } = client.devices.getSnapshot();
    const core = devices.find((d) => d.is_core);
    return !!core && core.id === thisDeviceId;
  };

  /** `waitMs`: how long to wait for a picture that is not in the list (yet). */
  async function bytesOf(src: string, waitMs = 0): Promise<NoteImageBytes | null> {
    const id = noteImageFileId(src);
    if (!id) return null;
    const row = await findRow(id, waitMs);
    if (!row) return null;
    const done = (f: { bytes: Uint8Array; name: string }, r: StorageFile): NoteImageBytes => ({ bytes: f.bytes, name: r.file_name, mime: imageMime(r.file_name, r.mime_type) });
    try {
      return done(await fetchRow(row), row);
    } catch {
      // not on this PC and not on the relay any more: a PC that kept its copy can upload it again
      if (thisIsCore()) return null;
    }
    try {
      if (!row.restore_requested_at) await client.storage.requestRestore(row.id);
      const fresh = await waitFor(
        client.storage,
        () => {
          const r = rowOf(row.id);
          return r && r.transfer_id !== row.transfer_id ? r : undefined;
        },
        restoreMs,
      );
      if (!fresh) return null;
      return done(await fetchRow(fresh), fresh);
    } catch {
      return null;
    }
  }

  function resolve(src: string): Promise<string | null> {
    const hit = urls.get(src);
    if (hit) return Promise.resolve(hit);
    const running = pending.get(src);
    if (running) return running;
    const p = bytesOf(src, arriveMs)
      .then((f) => {
        if (!f || typeof URL.createObjectURL !== 'function') return null;
        const url = URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: f.mime }));
        urls.set(src, url);
        return url;
      })
      .finally(() => pending.delete(src));
    pending.set(src, p);
    return p;
  }

  /**
   * The folder was called something else before. Give the old one today's name so its pictures stay in one place.
   * Left alone when a folder with today's name is already there (the user would lose track of which is which).
   */
  async function adoptOldFolder(): Promise<string | undefined> {
    const name = opts.folderName();
    const top = client.storage.getSnapshot().folders.filter((f) => f.parent_id === null);
    if (top.some((f) => f.name === name)) return undefined;
    const old = top.find((f) => opts.oldFolderNames?.includes(f.name));
    if (!old) return undefined;
    try {
      await client.storage.renameFolder(old.id, name);
      return old.id;
    } catch {
      return undefined;
    }
  }

  /** The top-level folder pictures are filed in: found by name, made when it is not there. */
  async function folderId(): Promise<string> {
    const name = opts.folderName();
    const find = () => client.storage.getSnapshot().folders.find((f) => f.parent_id === null && f.name === name)?.id;
    const have = find() ?? (await adoptOldFolder());
    if (have) return have;
    try {
      return (await client.storage.createFolder(name, null)).id;
    } catch (e) {
      // made a moment ago by another drop or another device
      const again = find() ?? (await waitFor(client.storage, find, 3000));
      if (again) return again;
      throw e;
    }
  }

  async function upload(file: File): Promise<{ src: string; alt: string }> {
    const small = await shrinkImage(file);
    if (small.size > opts.maxBytes) throw new Error(opts.tooLarge(file.name));
    const row = await client.storage.upload(small, await folderId());
    const src = noteImageSrc(row.id);
    // show it from what is in hand instead of reading it back
    if (typeof URL.createObjectURL === 'function') urls.set(src, URL.createObjectURL(small));
    return { src, alt: file.name };
  }

  async function embed(markdown: string) {
    const data = new Map<string, string>();
    for (const { ref, crop, key } of noteImageUses(markdown)) {
      const whole = await bytesOf(ref);
      // what was cropped away must not leave in the file: a picture that cannot be cut counts as missing
      const f = whole && crop ? await cutImage(whole, crop) : whole;
      if (f) data.set(key, `data:${f.mime};base64,${toBase64(f.bytes)}`);
    }
    const out = embedNoteImages(markdown, data);
    return { markdown: out.markdown, missing: out.missing.length };
  }

  async function exportFile(markdown: string, fallbackName: string) {
    const out = await embed(markdown);
    return { name: noteFileName(markdown, fallbackName), bytes: new TextEncoder().encode(out.markdown.endsWith('\n') ? out.markdown : `${out.markdown}\n`), missing: out.missing };
  }

  /** Renames a folder left over from the old name, once the folder list has arrived (it may still be loading). */
  async function renameOldFolder(): Promise<void> {
    const hasOld = () => (client.storage.getSnapshot().folders.some((f) => f.parent_id === null && opts.oldFolderNames?.includes(f.name)) ? true : undefined);
    if (await waitFor(client.storage, hasOld, 10_000)) await adoptOldFolder();
  }

  return { resolve, upload, embed, exportFile, renameOldFolder };
}

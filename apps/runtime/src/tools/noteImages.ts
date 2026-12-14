// Pictures in a note the agent writes (save_note). A note shows a picture only from 저장소, as
// `![name](tarry-file:<storage file id>)`, so a picture the agent names by its path on this PC is put into
// 저장소 first and the path is replaced with that reference.
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { rt } from '../i18n.js';
import { inside, MIME, storeFile, topFolder } from './storage.js';
import type { ToolContext } from './types.js';

/** Bigger than this and a note becomes slow to open on a phone. */
export const NOTE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const NOTE_IMAGE_MAX_COUNT = 20;
const PICTURE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
/** What the folder was called before; used as it is when it is still there (the PC app renames it). */
const OLD_FOLDER = '기록 사진';

/** `![alt](target)` or `![alt](target "title")`; a target with spaces may be wrapped in <>. */
const IMAGE = /!\[([^\]]*)\]\(\s*(<[^>]+>|[^)\s]+)(\s+"[^"]*")?\s*\)/g;

export class NoteImageError extends Error {}

export interface NoteImagesResult {
  content: string;
  /** How many pictures were put into 저장소. */
  stored: number;
  /** Web addresses left as they were: the notepad does not load pictures from the network. */
  web: string[];
}

async function pictureFolder(ctx: ToolContext): Promise<string> {
  const name = rt(ctx.lang, 'noteImageFolder');
  const { data } = await ctx.sb.from('storage_folders').select('id,name').eq('user_id', ctx.userId).is('parent_id', null);
  const rows = data ?? [];
  const old = rows.find((f) => f.name === OLD_FOLDER);
  if (old && !rows.some((f) => f.name === name)) return old.id;
  return (await topFolder(ctx, name)).id;
}

/**
 * Puts every picture the note names by a path on this PC into 저장소 and rewrites the note to point at it.
 * All pictures are checked before any is uploaded, so a bad path leaves nothing behind.
 */
export async function embedNoteImages(ctx: ToolContext, content: string): Promise<NoteImagesResult> {
  const t = (key: Parameters<typeof rt>[1], vars?: Record<string, string | number>) => rt(ctx.lang, key, vars);
  const web: string[] = [];
  const local = new Map<string, { path: string; name: string }>();
  for (const m of content.matchAll(IMAGE)) {
    const target = m[2]!.replace(/^<|>$/g, '');
    if (/^(tarry-file:|data:image\/|blob:)/i.test(target)) continue;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) {
      if (!/^file:\/\//i.test(target)) {
        web.push(target);
        continue;
      }
    }
    if (!local.has(target)) local.set(target, { path: target, name: '' });
  }
  if (local.size === 0) return { content, stored: 0, web };
  if (local.size > NOTE_IMAGE_MAX_COUNT) throw new NoteImageError(t('noteImageTooMany', { max: NOTE_IMAGE_MAX_COUNT }));
  if (!ctx.storage) throw new NoteImageError(t('storageUnavailable'));

  // only from the run's working folder and from the files that came with messages
  const roots: string[] = [];
  for (const dir of [ctx.workDir, ctx.attachmentsDir]) {
    if (!dir) continue;
    try {
      roots.push(await realpath(dir));
    } catch {
      // a folder that is not there yet holds nothing to take
    }
  }
  const files: { target: string; bytes: Uint8Array; name: string; mime: string | null }[] = [];
  for (const target of local.keys()) {
    let raw = target;
    if (/^file:\/\//i.test(raw)) raw = raw.replace(/^file:\/\//i, '');
    try {
      raw = decodeURIComponent(raw);
    } catch {
      // not percent-encoded: use it as written
    }
    let path: string;
    try {
      path = await realpath(resolve(roots[0] ?? '/', raw));
    } catch {
      throw new NoteImageError(t('noteImageNotFound', { path: target }));
    }
    if (!roots.some((r) => inside(r, path))) throw new NoteImageError(t('noteImageOutside', { path: target }));
    const ext = extname(path).toLowerCase();
    if (!PICTURE.has(ext)) throw new NoteImageError(t('noteImageNotPicture', { path: target }));
    const st = await stat(path);
    if (!st.isFile()) throw new NoteImageError(t('noteImageNotFound', { path: target }));
    if (st.size > NOTE_IMAGE_MAX_BYTES) throw new NoteImageError(t('noteImageTooLarge', { path: target }));
    files.push({ target, bytes: new Uint8Array(await readFile(path)), name: basename(path).slice(0, 255), mime: MIME[ext] ?? null });
  }

  const folderId = await pictureFolder(ctx);
  const ids = new Map<string, string>();
  try {
    for (const f of files) ids.set(f.target, await storeFile(ctx, { bytes: f.bytes, fileName: f.name, mime: f.mime, folderId }));
  } catch (e) {
    // the note is not written, so the pictures already filed would be strays
    if (ids.size) await ctx.sb.from('storage_files').delete().eq('user_id', ctx.userId).in('id', [...ids.values()]);
    throw new NoteImageError(t('storageSaveFailed', { error: e instanceof Error ? e.message : String(e) }));
  }
  const names = new Map(files.map((f) => [f.target, f.name]));
  const out = content.replace(IMAGE, (whole, alt: string, wrapped: string) => {
    const target = wrapped.replace(/^<|>$/g, '');
    const id = ids.get(target);
    return id ? `![${alt.trim() || names.get(target) || ''}](tarry-file:${id})` : whole;
  });
  return { content: out, stored: ids.size, web };
}

/** Ids of the pictures a note points at, for removing them when the note could not be saved. */
export function noteImageIds(content: string): string[] {
  return [...content.matchAll(/\(tarry-file:([0-9a-f-]{36})\)/gi)].map((m) => m[1]!);
}

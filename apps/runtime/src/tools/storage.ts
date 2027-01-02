// save_to_storage: the agent puts a file it made (or a whole small project, zipped) into the user's 저장소.
// Only paths inside the run's working folder, never secret files; code and projects go to a "개발" folder by default.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { rt } from '../i18n.js';
import { isSecretFile, zipFolder, ZipLimitError } from '../storage/zip.js';
import { defineTool, fail, ok, type ToolContext } from './types.js';

/** The relay's cap for one file. */
export const STORAGE_MAX_BYTES = 100 * 1024 * 1024;
export const STORAGE_MAX_ZIP_FILES = 5_000;
const NAME_MAX = 255;

export const MIME: Record<string, string> = {
  '.zip': 'application/zip',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.html': 'text/html',
  '.css': 'text/css',
  '.csv': 'text/csv',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.ts': 'text/plain',
  '.tsx': 'text/plain',
  '.py': 'text/x-python',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

const json = (v: unknown) => JSON.stringify(v);

export function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** The top-level folder with this name (any case), made when there is none. */
export async function topFolder(ctx: ToolContext, name: string): Promise<{ id: string; name: string }> {
  const find = async () => {
    const { data, error } = await ctx.sb.from('storage_folders').select('id,name').eq('user_id', ctx.userId).is('parent_id', null);
    if (error) throw new Error(error.message);
    return (data ?? []).find((f) => String(f.name).toLowerCase() === name.toLowerCase()) ?? null;
  };
  const found = await find();
  if (found) return { id: found.id, name: found.name };
  const { data, error } = await ctx.sb
    .from('storage_folders')
    .insert({ id: randomUUID(), user_id: ctx.userId, name, parent_id: null })
    .select('id,name')
    .single();
  if (!error && data) return { id: data.id, name: data.name };
  // another device made it at the same moment: use theirs
  const again = await find();
  if (again) return { id: again.id, name: again.name };
  throw new Error(error?.message ?? 'folder not created');
}

/** A plain copy on this PC, like the app keeps for its own uploads: 보관소 can open it and restore it from here. */
async function keepLocal(dir: string, transferId: string, name: string, bytes: Uint8Array): Promise<void> {
  const folder = join(dir, transferId);
  await mkdir(folder, { recursive: true });
  const part = join(folder, `.${name}.part`);
  await writeFile(part, bytes);
  await rename(part, join(folder, name));
}

/**
 * Puts one file into 저장소: the bytes on the relay, a plain copy on this PC, and the entry the apps list.
 * Answers with the entry's id. When the copy or the entry cannot be made the blob is taken off the relay again.
 */
export async function storeFile(ctx: ToolContext, f: { bytes: Uint8Array; fileName: string; mime: string | null; folderId: string }): Promise<string> {
  if (!ctx.storage) throw new Error('no storage');
  const transferId = await ctx.storage.upload(f.bytes, f.fileName, f.mime);
  try {
    if (ctx.attachmentsDir) await keepLocal(ctx.attachmentsDir, transferId, f.fileName, f.bytes);
    const { data, error } = await ctx.sb
      .from('storage_files')
      .insert({ id: randomUUID(), user_id: ctx.userId, folder_id: f.folderId, transfer_id: transferId, origin_transfer_id: transferId, file_name: f.fileName, mime_type: f.mime, size: f.bytes.length })
      .select('id')
      .single();
    if (error || !data) throw new Error(error?.message ?? 'no row');
    return data.id;
  } catch (e) {
    // no entry was made: do not leave the blob on the relay either (the copy is the original, so it is required)
    await ctx.storage.remove(transferId).catch(() => undefined);
    throw e;
  }
}

const saveToStorage = defineTool({
  name: 'save_to_storage',
  description:
    '작업 폴더나 사용자가 허용한 폴더 안의 파일이나 폴더를 사용자의 보관소 저장소에 넣는다 (사용자의 PC 저장소에서 보인다). 폴더는 하나의 .zip으로 묶고 node_modules, .git, 빌드 결과물은 뺀다. .env, 키, 인증서 같은 비밀 파일은 넣지 않는다. folder를 비우면 저장소의 "개발" 폴더(없으면 만든다)에 들어간다. 사용자가 저장소에 넣어 달라고 했을 때만 쓴다.',
  schema: z.object({
    path: z.string().trim().min(1).max(1000).describe('작업 폴더 기준 상대 경로 또는 작업 폴더나 허용한 폴더 안의 절대 경로'),
    folder: z.string().trim().min(1).max(60).optional().describe('넣을 저장소 최상위 폴더 이름 (없으면 만든다). 기본 "개발"'),
    name: z.string().trim().min(1).max(200).optional().describe('저장소에 보일 이름 (폴더면 .zip이 붙는다). 기본은 원래 이름'),
  }),
  async handler(ctx, a) {
    const t = (key: Parameters<typeof rt>[1], vars?: Record<string, string | number>) => rt(ctx.lang, key, vars);
    if (!ctx.storage) return fail(t('storageUnavailable'));
    if (!ctx.workDir) return fail(t('storageNoWorkDir'));
    const root = await realpath(ctx.workDir);
    let target: string;
    try {
      target = await realpath(resolve(root, a.path));
    } catch {
      return fail(t('storageNotFound', { path: a.path }));
    }
    if (![root, ...(ctx.folders ?? [])].some((r) => inside(r, target))) return fail(t('storageOutside'));
    const st = await stat(target);

    let bytes: Uint8Array;
    let fileName: string;
    let zipped: { files: number; skipped: string[] } | null = null;
    if (st.isDirectory()) {
      const base = (a.name ?? basename(target)).replace(/\.zip$/i, '') || 'project';
      try {
        const z = await zipFolder(target, base, { maxFiles: STORAGE_MAX_ZIP_FILES, maxBytes: STORAGE_MAX_BYTES });
        if (z.files === 0) return fail(t('storageEmptyFolder'));
        bytes = z.bytes;
        zipped = { files: z.files, skipped: z.skipped };
      } catch (e) {
        if (e instanceof ZipLimitError) return fail(e.reason === 'too_many_files' ? t('storageTooManyFiles', { max: STORAGE_MAX_ZIP_FILES }) : t('storageTooLarge'));
        throw e;
      }
      fileName = `${base}.zip`;
    } else if (st.isFile()) {
      if (isSecretFile(basename(target))) return fail(t('storageSecret'));
      if (st.size > STORAGE_MAX_BYTES) return fail(t('storageTooLarge'));
      bytes = new Uint8Array(await readFile(target));
      fileName = a.name ?? basename(target);
    } else {
      return fail(t('storageNotFound', { path: a.path }));
    }
    if (bytes.length > STORAGE_MAX_BYTES) return fail(t('storageTooLarge'));
    fileName = fileName.replace(/[\\/]/g, '_').slice(0, NAME_MAX);
    if (isSecretFile(fileName)) return fail(t('storageSecret'));

    const folder = await topFolder(ctx, a.folder ?? t('storageDevFolder'));
    const mime = MIME[extname(fileName).toLowerCase()] ?? null;
    try {
      const id = await storeFile(ctx, { bytes, fileName, mime, folderId: folder.id });
      return ok(json({ id, name: fileName, folder: folder.name, where: t('storageWhere'), size: bytes.length, ...(zipped ? { zipped: true, files: zipped.files, skipped: zipped.skipped } : {}) }));
    } catch (e) {
      return fail(t('storageSaveFailed', { error: e instanceof Error ? e.message : String(e) }));
    }
  },
});

export const storageTools = [saveToStorage];

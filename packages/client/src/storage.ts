import { UuidSchema, type Language, type StorageFile, type StorageFolder } from '@tarry/shared';
import { TarryError, unwrap, unwrapMaybe, unwrapVoid } from './errors.js';
import { tr } from './messages.js';
import { allRows } from './util.js';
import type { ClientContext } from './types.js';

export const STORAGE_FOLDER_NAME_MAX = 60;
export const STORAGE_FILE_NAME_MAX = 255;
/** Folders nest up to 3 levels: a top-level folder is depth 1. */
export const STORAGE_MAX_DEPTH = 3;
/** Ids per bulk update, so that the request address stays short enough. */
const RESTORE_QUERY_IDS = 100;

/** The entry of a transfer id, which is the current one of a row or the one it was created with. */
export function storageFileOf(transferId: string, files: readonly StorageFile[]): StorageFile | undefined {
  return files.find((f) => f.transfer_id === transferId) ?? files.find((f) => f.origin_transfer_id === transferId);
}

/** 1 for a top-level folder; 0 for null (the top level itself) or an unknown id. */
export function storageFolderDepth(folders: readonly StorageFolder[], folderId: string | null): number {
  const byId = new Map(folders.map((f) => [f.id, f]));
  let depth = 0;
  let cur = folderId === null ? undefined : byId.get(folderId);
  while (cur && depth <= folders.length) {
    depth += 1;
    cur = cur.parent_id === null ? undefined : byId.get(cur.parent_id);
  }
  return depth;
}

export interface AddStorageFileInput {
  /** From `client.files.send(...)`. */
  transferId: string;
  fileName: string;
  mimeType?: string | null;
  size: number;
  /** null/undefined = top level */
  folderId?: string | null;
}

/**
 * 저장소: a per-user file drawer with one level of folders. A row names a relay transfer plus display metadata;
 * the bytes are never stored here: they live on devices, and the relay keeps an upload for 48 hours.
 * Changes arrive through `client.realtime.addListener({ onDbChange })` as `table: 'storage_folders' | 'storage_files'`.
 */
export interface StorageApi {
  /** Every folder of the user as a flat list (`parent_id` null = top level), ordered by name. */
  listFolders(): Promise<StorageFolder[]>;
  /** `parentId` null/undefined = top level. At most `STORAGE_MAX_DEPTH` levels; a parent never changes afterwards. */
  createFolder(name: string, parentId?: string | null): Promise<StorageFolder>;
  renameFolder(id: string, name: string): Promise<StorageFolder>;
  /** Subfolders are deleted too; every file in the deleted subtree moves to the top level. */
  deleteFolder(id: string): Promise<void>;
  /** All of the user's files, newest first. */
  listFiles(): Promise<StorageFile[]>;
  addFile(input: AddStorageFileInput): Promise<StorageFile>;
  /**
   * Whether an entry holds this transfer. Ask this, not `listFiles()`, before deleting a blob: the server caps a
   * list (`max_rows`). Rejects when it cannot tell.
   */
  isFileStored(transferId: string): Promise<boolean>;
  /** null = top level */
  moveFile(id: string, folderId: string | null): Promise<StorageFile>;
  renameFile(id: string, fileName: string): Promise<StorageFile>;
  /** Removes the entry, then the blob on the relay unless a memo or another entry still uses it. */
  deleteFile(id: string): Promise<void>;
  /**
   * Asks for a file the relay no longer has: a device that kept its copy uploads it again (see `completeRestore`).
   * The answer arrives as a change of the row (`transfer_id`, `restored_at`), whenever such a device is next online.
   */
  requestRestore(id: string): Promise<StorageFile>;
  /** The same for many files. One already asked for keeps its request. */
  requestRestores(ids: readonly string[]): Promise<void>;
  /**
   * The answering half: points the entry at the transfer just uploaded and clears the request. Null when another
   * device closed it first.
   */
  completeRestore(id: string, transferId: string): Promise<StorageFile | null>;
}

const cleanFolderName = (name: string, lang: Language): string => {
  const n = name.trim();
  if (n.length < 1 || n.length > STORAGE_FOLDER_NAME_MAX) throw new TarryError('validation', tr(lang, 'folderNameLength'));
  return n;
};

const cleanFileName = (name: string, lang: Language): string => {
  const n = name.trim();
  if (n.length < 1 || n.length > STORAGE_FILE_NAME_MAX) throw new TarryError('validation', tr(lang, 'fileNameLength'));
  return n;
};

/** unique violation (23505) = the name is taken under that parent; the depth trigger raises `storage_folder_too_deep` */
function unwrapFolder<T>(res: { data: T | null; error: unknown }, lang: Language): T {
  const e = res.error as { code?: string; message?: string } | null;
  if (e?.message?.includes('storage_folder_too_deep')) throw new TarryError('validation', tr(lang, 'folderTooDeep'), res.error);
  if (e?.code === '23505') throw new TarryError('validation', tr(lang, 'folderNameTaken'), res.error);
  return unwrap(res);
}

export function createStorageApi(ctx: ClientContext): StorageApi {
  const { supabase } = ctx;

  async function isFileStored(transferId: string): Promise<boolean> {
    const res = await supabase.from('storage_files').select('id').eq('transfer_id', transferId).limit(1);
    return (unwrap(res) as unknown[]).length > 0;
  }

  /** Best effort: the entry is already gone, and the relay drops the blob after 48 hours anyway. */
  async function removeBlob(transferId: string): Promise<void> {
    if (!ctx.relay?.remove) return;
    try {
      // an unanswered check must not delete anything (`isFileStored` rejects then)
      const [memos, stored] = await Promise.all([
        supabase.from('messages').select('id').contains('attachment_transfer_ids', [transferId]).limit(1),
        isFileStored(transferId),
      ]);
      if (memos.error || memos.data?.length || stored) return;
      await ctx.relay.remove(transferId);
    } catch {
      /* ignored */
    }
  }

  return {
    async listFolders() {
      const res = await supabase.from('storage_folders').select('*').order('name', { ascending: true });
      return unwrap(res) as unknown as StorageFolder[];
    },

    async createFolder(name, parentId) {
      const lang = ctx.language();
      const clean = cleanFolderName(name, lang);
      const userId = await ctx.userId();
      const res = await supabase
        .from('storage_folders')
        .insert({ id: ctx.newId(), user_id: userId, parent_id: parentId ?? null, name: clean })
        .select('*')
        .single();
      return unwrapFolder(res, lang) as unknown as StorageFolder;
    },

    async renameFolder(id, name) {
      const lang = ctx.language();
      const res = await supabase
        .from('storage_folders')
        .update({ name: cleanFolderName(name, lang) })
        .eq('id', id)
        .select('*')
        .single();
      return unwrapFolder(res, lang) as unknown as StorageFolder;
    },

    async deleteFolder(id) {
      unwrapVoid(await supabase.from('storage_folders').delete().eq('id', id));
    },

    async listFiles() {
      return allRows<StorageFile>((from, to) =>
        supabase.from('storage_files').select('*').order('created_at', { ascending: false }).order('id').range(from, to),
      );
    },

    async addFile(input) {
      const lang = ctx.language();
      if (!UuidSchema.safeParse(input.transferId).success) throw new TarryError('validation', tr(lang, 'invalidTransferId'));
      const fileName = cleanFileName(input.fileName, lang);
      if (!Number.isInteger(input.size) || input.size < 0) throw new TarryError('validation', tr(lang, 'invalidFileSize'));
      const userId = await ctx.userId();
      const res = await supabase
        .from('storage_files')
        .insert({
          id: ctx.newId(),
          user_id: userId,
          folder_id: input.folderId ?? null,
          transfer_id: input.transferId,
          origin_transfer_id: input.transferId,
          file_name: fileName,
          mime_type: input.mimeType ?? null,
          size: input.size,
        })
        .select('*')
        .single();
      return unwrap(res) as unknown as StorageFile;
    },

    isFileStored,

    async moveFile(id, folderId) {
      const res = await supabase.from('storage_files').update({ folder_id: folderId }).eq('id', id).select('*').single();
      return unwrap(res) as unknown as StorageFile;
    },

    async renameFile(id, fileName) {
      const res = await supabase
        .from('storage_files')
        .update({ file_name: cleanFileName(fileName, ctx.language()) })
        .eq('id', id)
        .select('*')
        .single();
      return unwrap(res) as unknown as StorageFile;
    },

    async deleteFile(id) {
      const res = await supabase.from('storage_files').delete().eq('id', id).select('transfer_id').maybeSingle();
      unwrapVoid(res);
      const transferId = (res.data as { transfer_id?: string } | null)?.transfer_id;
      if (transferId) await removeBlob(transferId);
    },

    async requestRestore(id) {
      const res = await supabase
        .from('storage_files')
        .update({ restore_requested_at: new Date(ctx.now()).toISOString() })
        .eq('id', id)
        .select('*')
        .single();
      return unwrap(res) as unknown as StorageFile;
    },

    async requestRestores(ids) {
      const at = new Date(ctx.now()).toISOString();
      for (let from = 0; from < ids.length; from += RESTORE_QUERY_IDS) {
        const res = await supabase
          .from('storage_files')
          .update({ restore_requested_at: at })
          .in('id', ids.slice(from, from + RESTORE_QUERY_IDS))
          .is('restore_requested_at', null);
        unwrapVoid(res);
      }
    },

    async completeRestore(id, transferId) {
      if (!UuidSchema.safeParse(transferId).success) throw new TarryError('validation', tr(ctx.language(), 'invalidTransferId'));
      const res = await supabase
        .from('storage_files')
        .update({ transfer_id: transferId, restored_at: new Date(ctx.now()).toISOString(), restore_requested_at: null })
        .eq('id', id)
        .not('restore_requested_at', 'is', null)
        .select('*')
        .maybeSingle();
      return unwrapMaybe(res) as unknown as StorageFile | null;
    },
  };
}
